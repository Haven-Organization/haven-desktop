/*
 * Social Overlay — Action Helpers
 *
 * All Matrix calls go through the existing MatrixClientPeg singleton.
 * No new client instances are created here.
 */

import {
    type ISendEventResponse,
    type MatrixClient,
    type MatrixEvent,
    type Room,
    EventStatus,
    EventType,
    JoinRule,
    KnownMembership,
    MatrixError,
    Method,
    ReceiptType,
} from "matrix-js-sdk/src/matrix";

import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { calculateRoomVia, parsePermalink } from "../../../../element-web/apps/web/src/utils/permalinks/Permalinks";
import {
    uploadFile,
    infoForImageFile,
    infoForAudioFile,
    infoForVideoFile,
} from "../../../../element-web/apps/web/src/ContentMessages";
import {
    MSC4501_EVENT_POST,
    MSC4501_PROFILE_ROOM_KEY,
    MSC4501_PROFILE_ROOM_ID_KEY_LEGACY,
    MSC4501_RELATES_TO_KEY,
    MSC4501_REL_TYPE_REPOST,
    MSC4501_REL_TYPE_REPLY,
    ROOM_BANNER_EVENT_TYPE,
} from "./room-classifier";
import { markPendingLeave } from "./pendingRoomLeave";
import { resolveThreadRootId } from "./thread-relations";
import { applyMarkdownAndEmote } from "./socialSlashCommands";
import { attachMentions } from "./mentionPills";
import {
    addQuoteFallback,
    addReplyFallback,
    canRepostInline,
    plainRepostContent,
    type RelatedPost,
} from "./postFallback";
import { canPostAtRoot, mayUserSend } from "./socialChat";
import { getPostSender, getSender, isAccountInRoom } from "../../framework/multiAccount/sendAs";
import { getSecondaryClient } from "../../framework/multiAccount/secondarySync";
import { getPerMessageProfile } from "../../../../element-web/apps/web/src/utils/PerMessageProfile";
import { isStagedSticker, STICKER_EVENT_TYPE, stagedStickerContent, type PostAttachmentFile } from "./stagedSticker";

/** Dispatched whenever the user's MSC4501 profile_room_id link is set or cleared, so any mounted
 *  component with its own cached copy (e.g. useProfileRoomLink) knows to re-fetch it — needed
 *  because the setter is often called from a Modal.createDialog tree (Room Settings), which is a
 *  separate React root with no shared props/context back to SocialHomeView. */
export const PROFILE_ROOM_LINK_CHANGED = "social_profile_room_link_changed";

// ---------------------------------------------------------------------------
// Room editing helpers
// ---------------------------------------------------------------------------

export async function updateRoomName(client: MatrixClient, roomId: string, name: string): Promise<void> {
    await client.sendStateEvent(roomId, EventType.RoomName, { name }, "");
}

/** Sets a room's avatar to an image file (uploaded first) or an mxc URL already on a server. */
export async function updateRoomAvatar(client: MatrixClient, roomId: string, file: File | string): Promise<void> {
    const url = typeof file === "string" ? file : (await client.uploadContent(file)).content_uri;
    await client.sendStateEvent(roomId, EventType.RoomAvatar, { url }, "");
}

/** Sets a room's banner to an image file (uploaded first) or an mxc URL already on a server. */
export async function updateRoomBanner(client: MatrixClient, roomId: string, file: File | string): Promise<void> {
    const url = typeof file === "string" ? file : (await client.uploadContent(file)).content_uri;
    // ROOM_BANNER_EVENT_TYPE is a Haven-specific event type, not part of matrix-js-sdk's own
    // StateEvents map, so sendStateEvent's content type can't be inferred from it.
    const content = typeof file === "string" ? { url } : { url, info: { mimetype: file.type } };
    await client.sendStateEvent(roomId, ROOM_BANNER_EVENT_TYPE as any, content, "");
}

export async function removeRoomBanner(client: MatrixClient, roomId: string): Promise<void> {
    await client.sendStateEvent(roomId, ROOM_BANNER_EVENT_TYPE as any, {}, "");
}

// ---------------------------------------------------------------------------
// MSC4501 — profile room pointer (depends on MSC4133 for the profile-field mechanism itself)
// ---------------------------------------------------------------------------

/** The MSC4501_PROFILE_ROOM_KEY value shape since the MSC's 2026-08 block-ification (see that
 *  constant's own doc in room-classifier.ts). */
interface ProfileRoomLinkValue {
    room_id: string;
    via?: string[];
}

/** Low-level PUT, shared by setProfileRoomLink and clearProfileRoomLink's fallback — throws on
 *  failure instead of swallowing, so callers that need to know whether it actually worked can.
 *  `via` should be calculateRoomVia(room) for a real link, or omitted/empty for the empty-string
 *  clear fallback (nothing to route to once cleared). */
async function putProfileRoomLink(client: MatrixClient, roomId: string, via: string[] = []): Promise<void> {
    // setProfileInfo's TS overloads only know about "avatar_url"/"displayname", but the endpoint
    // itself (PUT /profile/$userId/$info) is generic — content must be `{ [info]: value }`, same
    // shape as the two built-in overloads use, just keyed by our own MSC4501 field name.
    const info = MSC4501_PROFILE_ROOM_KEY as unknown as "displayname";
    const value: ProfileRoomLinkValue = { room_id: roomId, ...(via.length ? { via } : {}) };
    const content = { [MSC4501_PROFILE_ROOM_KEY]: value } as unknown as { displayname: string };
    await client.setProfileInfo(info, content);
}

/** Best-effort — used from room creation, where a failure to write this secondary metadata
 *  shouldn't block the room itself from being created. `via` is computed from the room's own
 *  locally-known state (calculateRoomVia) when it's already a real Room object — falls back to no
 *  via hints if the caller only has a bare room id (e.g. /setprofileroom run before the room's
 *  state has fully loaded), same as a repost/reply's own relates_to.via does. */
export async function setProfileRoomLink(client: MatrixClient, roomId: string): Promise<void> {
    const room = client.getRoom(roomId);
    try {
        await putProfileRoomLink(client, roomId, room ? calculateRoomVia(room) : []);
    } catch (err) {
        // eslint-disable-next-line no-console
        console.error("setProfileRoomLink failed (server may not support MSC4133 profile writes)", err);
    }
    defaultDispatcher.dispatch({ action: PROFILE_ROOM_LINK_CHANGED });
}

/** Haven: makes an existing room your profile ("Use Existing Room"). Unlike setProfileRoomLink, a
 *  failure is rethrown so the user can be told it didn't work. */
export async function linkExistingProfileRoom(client: MatrixClient, room: Room): Promise<void> {
    await putProfileRoomLink(client, room.roomId, calculateRoomVia(room));
    defaultDispatcher.dispatch({ action: PROFILE_ROOM_LINK_CHANGED });
}

/** Removes the MSC4501 profile_room pointer from the user's own profile — no SDK wrapper exists
 *  for DELETE on a per-key profile field, so this calls the endpoint directly via client.http.
 *  Also deletes the legacy MSC4501_PROFILE_ROOM_ID_KEY_LEGACY value if present, so an old link
 *  doesn't resurface via getProfileRoomLink's own backwards-compat fallback the moment the new key
 *  is gone — an explicit unlink should mean actually unlinked, not "now reading a stale value from
 *  before the rename". Unlike setProfileRoomLink, this one rethrows if both the new key's DELETE
 *  and its PUT-empty-string fallback fail, so the caller (the Unlink Profile button) can show the
 *  user a real error instead of silently no-oping — that silence was exactly why a previous attempt
 *  at this looked broken. The legacy key's own delete is best-effort only (logged, not rethrown) -
 *  it's already unreachable via any read path once the new key is gone/empty, so a failure there
 *  isn't worth failing the whole unlink over. */
export async function clearProfileRoomLink(client: MatrixClient): Promise<void> {
    const path = `/profile/${encodeURIComponent(client.getSafeUserId())}/${encodeURIComponent(MSC4501_PROFILE_ROOM_KEY)}`;
    try {
        await client.http.authedRequest(Method.Delete, path);
    } catch (deleteErr) {
        // eslint-disable-next-line no-console
        console.error("clearProfileRoomLink: DELETE failed, falling back to PUT empty string", deleteErr);
        try {
            await putProfileRoomLink(client, "");
        } catch (putErr) {
            // eslint-disable-next-line no-console
            console.error("clearProfileRoomLink: fallback PUT also failed", putErr);
            throw putErr; // nothing actually changed — don't dispatch PROFILE_ROOM_LINK_CHANGED.
        }
    }

    const legacyPath = `/profile/${encodeURIComponent(client.getSafeUserId())}/${encodeURIComponent(MSC4501_PROFILE_ROOM_ID_KEY_LEGACY)}`;
    try {
        await client.http.authedRequest(Method.Delete, legacyPath);
    } catch (legacyErr) {
        // Best-effort - a 404 (never set, or already gone) is the common case, not a real error.
        // eslint-disable-next-line no-console
        console.error("clearProfileRoomLink: legacy profile_room_id DELETE failed (non-fatal)", legacyErr);
    }

    defaultDispatcher.dispatch({ action: PROFILE_ROOM_LINK_CHANGED });
}

/** Reads the user's MSC4501 profile_room link directly from their account profile (not from any
 *  locally-cached state) — `null` once confirmed unset (never linked, or `GET` 404s because the
 *  key was deleted), never throws. Prefers the current block-shaped MSC4501_PROFILE_ROOM_KEY;
 *  falls back to the legacy flat-string MSC4501_PROFILE_ROOM_ID_KEY_LEGACY only when the new key is
 *  entirely absent (read-only compat - see that constant's own doc). Only ever returns the room id
 *  - via is consumed internally where it's actually used (setProfileRoomLink re-derives it fresh
 *  from local room state rather than round-tripping whatever was last written) rather than
 *  threaded through every one of this function's many callers, most of which only ever wanted the
 *  room id in the first place.
 *
 *  Fetches the *whole* profile (no `info` filter) rather than requesting this one key via
 *  `getProfileInfo(userId, key)` — the latter silently came back empty for this custom
 *  MSC4133-style field on every user except yourself. ViewProfileSource.tsx's dev-mode "View
 *  Source" dialog (which does show the field correctly for any user) fetches the unfiltered
 *  profile the same way this now does — matching the known-working path instead of the
 *  single-field one Synapse apparently doesn't extend to arbitrary keys. */
export async function getProfileRoomLink(client: MatrixClient, userId: string): Promise<string | null> {
    try {
        const profile = (await withTimeout(client.getProfileInfo(userId), 15_000)) as unknown as Record<
            string,
            unknown
        >;
        const value = profile[MSC4501_PROFILE_ROOM_KEY];
        if (value && typeof value === "object" && typeof (value as ProfileRoomLinkValue).room_id === "string") {
            return (value as ProfileRoomLinkValue).room_id || null;
        }
        const legacy = profile[MSC4501_PROFILE_ROOM_ID_KEY_LEGACY];
        return typeof legacy === "string" && legacy ? legacy : null;
    } catch {
        return null;
    }
}

/** Matches both the legacy !localpart:server.name room ID format and room version 12+'s
 *  hash-based !opaque form with no server name suffix (the same change event IDs already went
 *  through) — the trailing :server part is optional, not required. */
export const PROFILE_ROOM_ID_PATTERN = /^![^\s:]+(:[^\s]+)?$/;

/** Races `promise` against a timeout — several matrix-js-sdk calls used in profile-room resolution
 *  accept no timeout or AbortSignal of their own, and a request that never settles (e.g. resolving a
 *  bridged/fediverse user's profile info/room from an unresponsive remote homeserver) can otherwise
 *  hang forever with no rejection at all, which a try/catch can't do anything about. Rejects with
 *  `timedOut` on expiry so callers can tell that apart from a real failure if they ever need to.
 *  Exported so callers needing a broader safety net than any single call here can reuse it too (see
 *  handleViewUser in SocialHomeView.tsx). */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timedOut")), ms);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (err) => {
                clearTimeout(timer);
                reject(err);
            },
        );
    });
}

export type ProfileRoomResolution =
    /** client.getRoom(profileRoomId) now returns a usable Room — already joined, or just peeked. */
    | { kind: "room" }
    /** Not joined and not (fully) peekable, but enough of the room's public summary came back to
     *  show a lightweight preview with a Follow/Request Follow call to action. roomType is read
     *  from the same m.room.create "type" field getRoomType() reads for an already-loaded Room
     *  (MSC3827 exposes it on room summaries too), so SocialProfilePreview can tell a group from a
     *  profile room before ever joining it, for group-appropriate button wording (Join/Leave vs
     *  Follow/Unfollow). */
    | {
          kind: "preview";
          joinRule: "public" | "knock";
          name?: string;
          avatarUrl?: string;
          topic?: string;
          roomType?: string;
      }
    /** Invite-only/restricted, or the summary request was refused outright. */
    | { kind: "private" }
    /** profile_room_id missing, empty, or not shaped like a room ID at all. */
    | { kind: "invalid" };

/**
 * Resolves what should be shown for a user's linked MSC4501 profile room when the viewer isn't
 * already a member of it. Tries, in order: local room (already joined) -> the room's public
 * summary (MSC3266, no join required) -> a full peek of its timeline/state if the summary says
 * it's public and world-readable (reusing SocialRoomView wholesale, same as an already-joined
 * room, once that succeeds) -> a summary-only preview for public-but-not-world-readable or
 * knockable rooms -> "private" for anything else (invite-only, restricted, or a summary request
 * the server refused). Never throws. `via` routes the summary request to a room this homeserver
 * may not know yet, e.g. a group found in another server's room directory.
 */
export async function resolveProfileRoom(
    client: MatrixClient,
    profileRoomId: string | null | undefined,
    via?: string[],
): Promise<ProfileRoomResolution> {
    if (!profileRoomId || !PROFILE_ROOM_ID_PATTERN.test(profileRoomId)) return { kind: "invalid" };
    // client.getRoom() returning non-null only means the SDK has *a* Room object cached for this
    // ID - matrix-js-sdk keeps left-room objects around locally rather than evicting them the
    // instant you leave, so this used to treat "I left this room a moment ago" the same as "I'm
    // still a member", routing straight into the full joined-room view (viewRoom -> SocialRoomView)
    // instead of falling through to the summary/preview path below meant for non-members. Checking
    // actual membership here is what makes re-visiting a profile after unfollowing it correctly
    // show the Follow/preview state instead of looking like you're still following.
    const cachedRoom = client.getRoom(profileRoomId);
    if (cachedRoom?.getMyMembership() === KnownMembership.Join) return { kind: "room" };

    let summary;
    try {
        summary = await withTimeout(client.getRoomSummary(profileRoomId, via), 15_000);
    } catch {
        return { kind: "private" };
    }
    // RoomSummary types join_rule narrowly as Knock | Public (its origin, IPublicRoomsChunkRoom,
    // predates knock_restricted etc. in the spec) — widen to what the server can actually send.
    const joinRule = summary.join_rule as unknown as string | undefined;

    const isKnockJoinRule = joinRule === JoinRule.Knock || joinRule === "knock_restricted";

    // World-readable is independent of join_rule — a knock(_restricted) room can still be peeked
    // for its posts even though actually following it needs a request, same as a public one. Used
    // to only ever attempt the peek for joinRule === Public, so a peekable knock room's profile
    // always fell to the summary-only preview below with no posts, even though SocialRoomView (the
    // same view a public peek already reuses) already fully supports browsing a non-member's
    // peeked room and sending a follow/knock request from right there.
    if ((joinRule === JoinRule.Public || isKnockJoinRule) && summary.world_readable) {
        try {
            await withTimeout(client.peekInRoom(profileRoomId), 15_000);
            return { kind: "room" };
        } catch {
            // Summary said world-readable but the peek itself was refused/failed — fall back to
            // the lightweight summary-only preview below rather than "private", since the room
            // genuinely is public/knockable.
        }
    }

    if (joinRule === JoinRule.Public) {
        return {
            kind: "preview",
            joinRule: "public",
            name: summary.name,
            avatarUrl: summary.avatar_url,
            topic: summary.topic,
            roomType: summary.room_type,
        };
    }

    if (isKnockJoinRule) {
        return {
            kind: "preview",
            joinRule: "knock",
            name: summary.name,
            avatarUrl: summary.avatar_url,
            topic: summary.topic,
            roomType: summary.room_type,
        };
    }

    return { kind: "private" };
}

// ---------------------------------------------------------------------------
// Read receipts
// ---------------------------------------------------------------------------

/**
 * Marks a post as read — sent whenever the user engages with it (opening it, replying, reposting/
 * quote-posting, or reacting), per MSC4501's expectation that these interactions imply the post was
 * seen even if it never scrolled through the timeline naturally (e.g. reached via a matrix.to link
 * or already scrolled past before the interaction happened). Respects Preferences > Presence > "Send
 * read receipts" the same way stock Element does (see notifications.ts's clearRoomNotification) —
 * off sends ReceiptType.ReadPrivate, a receipt visible only to the sending user's own other devices,
 * never broadcast to the room. Best-effort: the event may not be one the SDK has locally (theoretically
 * possible if it's since fallen out of the timeline window), and a receipt failure should never block
 * the real action that triggered it.
 */
export async function sendPostReadReceipt(client: MatrixClient, roomId: string, eventId: string): Promise<void> {
    const event = client.getRoom(roomId)?.findEventById(eventId);
    if (!event) return;
    const receiptType = SettingsStore.getValue("sendReadReceipts", roomId) ? ReceiptType.Read : ReceiptType.ReadPrivate;
    try {
        await client.sendReadReceipt(event, receiptType);
    } catch (err) {
        // eslint-disable-next-line no-console
        console.error("sendPostReadReceipt failed", err);
    }
}

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

/**
 * Uploads `file` and builds a standard media message content object (msgtype m.image/m.video/
 * m.audio/m.file, chosen by the file's own mime type) - the same shape a stock Element upload
 * sends, not a Social-only field other clients/bridges can't render. `caption` becomes `body`
 * (falling back to the real filename when empty, matching stock's own captionless-upload
 * convention) - `filename` is always set explicitly alongside it, since `body` holding a caption
 * instead of the real name is exactly the case `filename` exists to cover.
 *
 * Reuses `infoForImageFile`/`infoForAudioFile`/`infoForVideoFile` (exported from stock
 * ContentMessages.ts - see the "haven apps-framework patch" comments there) for thumbnail/
 * blurhash/duration generation and `uploadFile` for the actual upload, so attachments sent this
 * way get identical treatment (including E2EE for encrypted rooms) to the stock Upload button -
 * this function is really just `ContentMessages.sendContentToRoom`'s own content-building body,
 * called directly instead of through the immediate-send pipeline, since Social defers the actual
 * upload until the whole post (caption + attachment) is sent together as one call.
 */
export async function buildMediaMessageContent(
    client: MatrixClient,
    roomId: string,
    file: File,
    caption: string,
): Promise<Record<string, unknown>> {
    const filename = file.name || "attachment";
    const trimmedCaption = caption.trim();
    const info: Record<string, unknown> = { size: file.size };
    if (file.type) info.mimetype = file.type;
    const content: Record<string, unknown> = {
        body: trimmedCaption || filename,
        filename,
        msgtype: "m.file",
        info,
    };
    // A caption is a real post body like any other - it should get the same markdown/greentext
    // treatment a text-only post gets (see applyMarkdownAndEmote's own doc for why this is exported
    // from socialSlashCommands.ts rather than defined here). Skipped entirely for an empty caption
    // (body falls back to the filename above, which was never meant to be markdown-processed).
    if (trimmedCaption) {
        const formatted = applyMarkdownAndEmote(trimmedCaption, client, roomId);
        content.body = formatted.body;
        if (formatted.formattedBody) {
            content.format = "org.matrix.custom.html";
            content.formatted_body = formatted.formattedBody;
        }
    }

    try {
        if (file.type.startsWith("image/")) {
            content.msgtype = "m.image";
            Object.assign(info, await infoForImageFile(client, roomId, file));
        } else if (file.type.startsWith("audio/")) {
            content.msgtype = "m.audio";
            Object.assign(info, await infoForAudioFile(file));
        } else if (file.type.startsWith("video/")) {
            content.msgtype = "m.video";
            Object.assign(info, await infoForVideoFile(client, roomId, file));
        }
    } catch {
        // Thumbnailing/metadata read failed - fall back to a plain file attachment rather than
        // aborting the whole post, same graceful degrade stock's own sendContentToRoom uses.
        content.msgtype = "m.file";
    }

    const result = await uploadFile(client, roomId, file);
    if (result.file) content.file = result.file;
    if (result.url) content.url = result.url;
    return content;
}

/**
 * The event type to send for any new post/reply/repost. Defaults to a plain m.room.message per
 * MSC4501's Phase 1 rollout plan; when the "feature_msc4501_native_post_type" lab is enabled,
 * sends the native org.matrix.msc4501.social.post event type instead (MSC4501's Phase 2 behavior).
 */
function currentPostEventType(): string {
    return SettingsStore.getValue("feature_msc4501_native_post_type") ? MSC4501_EVENT_POST : "m.room.message";
}

/**
 * Whether posts go out as m.room.message, which clients without MSC4501 show: then a repost, quote
 * post or cross-posted reply carries a header line for them, as the bridges' do (postFallback.ts).
 */
function postsAreRoomMessages(): boolean {
    return currentPostEventType() === "m.room.message";
}

/** Haven: whether `userId` may reply in a room the user has joined: its power levels let them send there. */
export function canReplyIn(room: Room, userId: string): boolean {
    return room.getMyMembership() === KnownMembership.Join && mayUserSend(room, currentPostEventType(), userId);
}

/**
 * Haven: whether you can post in a room - you've joined it and its power levels let you send the
 * event type a post goes out as. Following someone joins their profile room, which usually only
 * its owner can post in, so being a member isn't enough.
 */
export function canPostIn(room: Room, userId: string): boolean {
    // Who may post at the top level, rather than only chat (socialChat.ts).
    return canReplyIn(room, userId) && canPostAtRoot(room, userId);
}

/**
 * Haven: sends a post, reply or repost. When it fails, the unsent copy the SDK keeps in the
 * room's timeline is dropped, since the error shows in Social and the text is still there to try
 * again; otherwise it sits in the room until someone finds and cancels it. The error still
 * reaches the caller.
 */
async function sendPostEvent(
    client: MatrixClient,
    roomId: string,
    content: Record<string, unknown>,
    eventType: string = currentPostEventType(),
): Promise<ISendEventResponse> {
    const txnId = client.makeTxnId();
    try {
        return await client.sendEvent(roomId, eventType as any, content, txnId);
    } catch (err) {
        discardUnsentEvent(client, roomId, txnId, err);
        throw err;
    }
}

function discardUnsentEvent(client: MatrixClient, roomId: string, txnId: string, err: unknown): void {
    let unsent: MatrixEvent | undefined = err instanceof MatrixError ? err.event : undefined;
    if (!unsent) {
        try {
            unsent = client
                .getRoom(roomId)
                ?.getPendingEvents()
                .find((e) => e.getTxnId() === txnId);
        } catch {
            // getPendingEvents throws when the client doesn't keep pending events apart.
        }
    }
    if (unsent?.status !== EventStatus.NOT_SENT) return;
    // Another of the user's accounts keeps the copy of what it failed to send (multiAccount/).
    const sender = unsent.getSender();
    const owner = sender && sender !== client.getUserId() ? getSecondaryClient(sender) : undefined;
    (owner ?? client).cancelPendingEvent(unsent);
}

/**
 * Sends a social post — see currentPostEventType() for which event type.
 */
export async function sendPost(
    client: MatrixClient,
    roomId: string,
    body: string,
    formattedBody?: string,
    file?: PostAttachmentFile,
    isEmote?: boolean,
): Promise<void> {
    const msgtype = isEmote ? "m.emote" : "m.text";
    // A sticker from the shelf goes out as an m.sticker event, its caption the typed text.
    const content: Record<string, unknown> = isStagedSticker(file)
        ? stagedStickerContent(client, roomId, file, body)
        : file
          ? await buildMediaMessageContent(client, roomId, file, body)
          : formattedBody
            ? { body, msgtype, format: "org.matrix.custom.html", formatted_body: formattedBody }
            : { body, msgtype, format: "plain" };
    attachMentions(content, getPostSender(client, roomId));
    await sendPostEvent(client, roomId, content, isStagedSticker(file) ? STICKER_EVENT_TYPE : undefined);
}

/**
 * Sends a threaded reply — see currentPostEventType() for which event type.
 * Follows the standard Matrix thread relation (m.thread) and includes m.in_reply_to.
 *
 * formattedBody/isEmote mirror sendPost's own params - the caller is expected to run typed text
 * through processSlashCommand (socialSlashCommands.ts) first, same as every top-level post
 * composer already does, rather than passing raw composer text straight through. Both are ignored
 * when file is set, same reasoning as sendPost's own file branch (a media caption doesn't carry
 * rich HTML formatting).
 */
export async function sendComment(
    client: MatrixClient,
    roomId: string,
    body: string,
    parentEventId: string,
    file?: PostAttachmentFile,
    formattedBody?: string,
    isEmote?: boolean,
): Promise<void> {
    const room = client.getRoom(roomId);
    // rel_type: m.thread's own event_id must always be the thread's single, true, flat root -
    // never the immediate parent - regardless of how deep this reply actually is (see
    // resolveThreadRootId's own comment: Synapse 400s "Cannot start threads from an event with a
    // relation" if it isn't). m.in_reply_to is the only field that varies with depth.
    const rootEventId = room ? await resolveThreadRootId(client, room, parentEventId) : parentEventId;

    // Ensure a Thread object exists for the post being replied to *before* sending. Stock Element
    // always has one by this point (opening the thread panel creates it), but Social's reply flow
    // never goes through that path. Without it, matrix-js-sdk's handleRemoteEcho (models/room.ts)
    // — which runs when the server confirms this event and replaces the local echo — resolves
    // `this.getThread(threadId)` to null and silently drops the confirmed event: it's a
    // thread-relation message so it doesn't live in the main timeline, and with no thread object to
    // route it into, it isn't added anywhere at all. The reply is visible only as long as its local
    // echo exists, then vanishes the moment the server confirms it. createThread is idempotent
    // (harmless if a thread already exists from an earlier reply). Keyed by rootEventId, not
    // parentEventId, to match the thread id the event being sent below will actually carry.
    if (room && !room.getThread(rootEventId)) {
        room.createThread(rootEventId, room.findEventById(rootEventId), [], false);
    }

    const msgtype = isEmote ? "m.emote" : "m.text";
    const content: Record<string, unknown> = isStagedSticker(file)
        ? stagedStickerContent(client, roomId, file, body)
        : file
          ? await buildMediaMessageContent(client, roomId, file, body)
          : formattedBody
            ? { body, msgtype, format: "org.matrix.custom.html", formatted_body: formattedBody }
            : { body, msgtype };
    // Only here, not on the profile cross-post below, so a mentioned user is notified once.
    attachMentions(content, getSender(client, roomId));
    content["m.relates_to"] = {
        "rel_type": "m.thread",
        "event_id": rootEventId,
        "is_falling_back": false,
        "m.in_reply_to": {
            event_id: parentEventId,
        },
    };
    await sendPostEvent(client, roomId, content, isStagedSticker(file) ? STICKER_EVENT_TYPE : undefined);
    void sendPostReadReceipt(client, roomId, parentEventId);

    // Best-effort cross-post into the replier's own profile feed, per MSC4501's "Cross-posting a
    // reply to your profile" — never blocks or fails the real in-thread reply above, which has
    // already sent successfully by this point regardless of what happens here. Opt-out via
    // Settings|Apps|Social ("Cross-post replies to your profile") - see SocialSettingsTab.tsx.
    if (SettingsStore.getValue("Social.crossPostReplies")) {
        try {
            await crossPostReply(client, roomId, parentEventId, body, file ? undefined : formattedBody);
        } catch (err: unknown) {
            // eslint-disable-next-line no-console
            console.error("crossPostReply failed (feed visibility only - the real reply already sent)", err);
        }
    }
}

/** Resolves the replied-to event's embeddable RepostContent and cross-posts the reply into the
 *  replier's own profile room — skipped entirely (not an error) when the replier has no profile
 *  room linked, or when they're already replying from within it (nothing to surface elsewhere). */
async function crossPostReply(
    client: MatrixClient,
    roomId: string,
    parentEventId: string,
    body: string,
    formattedBody?: string,
): Promise<void> {
    const replier = getSender(client, roomId);
    const profileRoomId = await getProfileRoomLink(client, replier);
    if (!profileRoomId || profileRoomId === roomId) return;
    // Another of the user's accounts replied: only in its own name, so only where it's the one that
    // sends in its profile room.
    if (replier !== client.getUserId() && getSender(client, profileRoomId) !== replier) return;

    const parentEvent = client.getRoom(roomId)?.findEventById(parentEventId);
    if (!parentEvent) return;

    const displayname = postAuthorDisplayName(parentEvent);
    const repliedTo: RepostContent = {
        event_id: parentEventId,
        room_id: roomId,
        sender: parentEvent.getSender() ?? "",
        ...(displayname ? { displayname } : {}),
        content: parentEvent.getContent(),
    };
    await crossPostReplyToProfile(client, profileRoomId, body, repliedTo, formattedBody);
}

/**
 * Embeds the original post's sender and its entire content (MSC4501 m.social.repost_of) so a
 * repost can be rendered, including attribution, without fetching the original event.
 */
/** via routing hints for `roomId`, computed from its locally-known state (calculateRoomVia) —
 *  empty when the room isn't locally known at all (shouldn't normally happen for a repost/reply,
 *  since RepostContent is always built from an already-fetched event, but a client sending a
 *  relates_to block should never throw over missing via, just omit it). Shared by sendRepost and
 *  crossPostReplyToProfile. */
function roomViaFor(client: MatrixClient, roomId: string): string[] {
    const room: Room | null = client.getRoom(roomId);
    return room ? calculateRoomVia(room) : [];
}

/**
 * The name a repost, quote post or cross-posted reply gives `event`'s author: the post's MSC4144
 * per-message profile name when it has one (a bridge posting as several people), otherwise the
 * sender's plain display name in the room. Never js-sdk's disambiguated "Name (@user:server)".
 */
export function postAuthorDisplayName(event: MatrixEvent): string | undefined {
    const profileName = getPerMessageProfile(event)?.displayname;
    if (profileName) return profileName;
    const raw = event.sender?.rawDisplayName;
    return raw && raw !== event.getSender() ? raw : undefined;
}

export interface RepostContent {
    event_id: string;
    room_id: string;
    sender: string;
    /** Original poster's display name at repost time. Optional per MSC4501 — clients fall back to
     *  the bare `sender` Matrix ID when absent, same as anywhere else a display name is unset. */
    displayname?: string;
    /** The original event's entire `content` (body, formatted_body, media fields, etc.), copied
     *  in as-is — not just `body` — so the repost renders identically to how the original was
     *  authored. */
    content: Record<string, unknown>;
}

/**
 * Sends a repost containing an org.matrix.msc4501.social.relates_to block with
 * rel_type: org.matrix.msc4501.social.repost — see currentPostEventType() for which event type.
 * `body` is either the reposting user's own commentary (a quote-post) or a matrix.to/matrix:
 * permalink to the reposted event (a boost/retweet) — see MSC4501's
 * Reposting/Boosting/Retweeting/Quote Posting section for why a boost uses a permalink rather than
 * an empty body.
 *
 * Also sends a 🔁 m.reaction annotating the reposted event, per MSC4501's Repost/boost counts
 * section, so any client can compute a repost/boost count via the same reaction-aggregation
 * mechanism used for likes — best-effort: silently skipped if we lack permission to react in the
 * reposted event's room (e.g. reposting from a room we're not joined to), same as the MSC allows.
 * The repost/quote-post itself always succeeds regardless (it always lands in targetRoomId, the
 * reposting user's own room), independent of whether the reaction did.
 *
 * Returns whether the reaction actually went out - SocialEventTile.tsx's own boost button uses
 * this to optimistically show itself as reposted (and bump its own count) even when it didn't,
 * since the real reaction-based count can never reflect a repost sent this way and the boost post
 * itself still genuinely happened.
 *
 * `viewer` is the client the post was seen with, when `client` is another of the user's accounts
 * (postTarget.ts), which may not have its room.
 */
export async function sendRepost(
    client: MatrixClient,
    targetRoomId: string,
    body: string,
    reposted: RepostContent,
    file?: PostAttachmentFile,
    formatted?: { formattedBody?: string; isEmote?: boolean },
    viewer: MatrixClient = client,
): Promise<{ reactionSent: boolean }> {
    const via = roomViaFor(viewer, reposted.room_id);
    const related: RelatedPost = { ...reposted, via };
    const relation: Record<string, unknown> = {
        rel_type: MSC4501_REL_TYPE_REPOST,
        event_id: reposted.event_id,
        room_id: reposted.room_id,
        ...(via.length ? { via } : {}),
        sender: reposted.sender,
        ...(reposted.displayname ? { displayname: reposted.displayname } : {}),
    };
    // A plain repost: no words of the reposter's own, the body only a link to the post.
    const trimmed = body.trim();
    const isPlainRepost = !file && (!trimmed || parsePermalink(trimmed)?.eventId === reposted.event_id);
    let content: Record<string, unknown>;
    if (isPlainRepost && postsAreRoomMessages()) {
        // As the bridges send theirs: a copy of the post where it can be one (content_inline), so
        // a client without MSC4501 shows its media too, under a "🔁 reposted X's post:" line.
        const inline = canRepostInline(reposted.content);
        content = plainRepostContent(related, inline);
        content[MSC4501_RELATES_TO_KEY] = inline
            ? { ...relation, content_inline: true }
            : { ...relation, content: reposted.content };
    } else if (isStagedSticker(file)) {
        // A sticker quoting the post. Clients that show stickers show only the picture, so there's
        // no header line for them.
        content = stagedStickerContent(client, targetRoomId, file, body);
        content[MSC4501_RELATES_TO_KEY] = { ...relation, content: reposted.content };
    } else {
        content = file
            ? await buildMediaMessageContent(client, targetRoomId, file, body)
            : {
                  body,
                  msgtype: formatted?.isEmote ? "m.emote" : "m.text",
                  ...(formatted?.formattedBody
                      ? { format: "org.matrix.custom.html", formatted_body: formatted.formattedBody }
                      : { format: "plain" }),
              };
        content[MSC4501_RELATES_TO_KEY] = { ...relation, content: reposted.content };
        if (!isPlainRepost && postsAreRoomMessages()) addQuoteFallback(content, related);
    }
    await sendPostEvent(client, targetRoomId, content, isStagedSticker(file) ? STICKER_EVENT_TYPE : undefined);
    void sendPostReadReceipt(viewer, reposted.room_id, reposted.event_id);

    // Haven: skip the attempt outright when we already know it can't succeed - a repost/quote-post
    // of a post in a room we're only peeking (not joined), reachable via a profile viewed without
    // following it first, or a repost card pointing at an unjoined room. The repost/quote-post
    // itself already sent fine above regardless (it always lands in targetRoomId, the reposting
    // user's own room); this only concerns the 🔁 reaction this function separately annotates the
    // *original* event with, in reposted.room_id, which does need real membership there. Previously
    // always attempted and silently swallowed the failure below - harmless, but a guaranteed-to-fail
    // network request every single time from a room we're not in is easy to just not make. The
    // try/catch stays for the cases this check can't rule out (rate limits, a membership change
    // mid-request, etc.) - the MSC explicitly allows the count to simply not increment either way.
    const repostedRoom = viewer.getRoom(reposted.room_id);
    if (repostedRoom?.getMyMembership() !== KnownMembership.Join) return { reactionSent: false };
    // Another account reacts only where it's known to be, and not in an encrypted room, which it
    // would have to be syncing to know that it is one.
    if (
        client !== viewer &&
        (repostedRoom.hasEncryptionStateEvent() || !isAccountInRoom(viewer, client.getSafeUserId(), reposted.room_id))
    ) {
        return { reactionSent: false };
    }
    // Haven: the server refuses a second identical reaction (M_DUPLICATE_ANNOTATION), so a post
    // already given a 🔁 (reposted through the bridge, or quoted before) keeps that one. It still
    // counts as sent: the count already includes it, so the boost button mustn't add one more.
    if (hasOwnRepostReaction(repostedRoom, client.getSafeUserId(), reposted.event_id)) return { reactionSent: true };
    try {
        await sendRepostReaction(client, reposted.room_id, reposted.event_id);
        return { reactionSent: true };
    } catch {
        // Not joined/no permission to react in the reposted event's own room — the repost
        // itself already sent fine above, and the MSC explicitly allows the count to simply
        // not increment from this repost in that case. Haven: the failed reaction is dropped
        // from the room's unsent messages too, or it'd ask the user to retry or delete it.
        discardUnsentRepostReaction(client, reposted.room_id, reposted.event_id);
        return { reactionSent: false };
    }
}

function isRepostReaction(event: MatrixEvent, eventId: string): boolean {
    const relation = event.getRelation();
    return (
        event.getType() === EventType.Reaction &&
        relation?.rel_type === "m.annotation" &&
        relation.event_id === eventId &&
        relation.key?.replace(/\uFE0F/g, "") === "🔁"
    );
}

/** Whether `userId` already has a 🔁 reaction on the event (sent, or still being sent). */
function hasOwnRepostReaction(room: Room, userId: string, eventId: string): boolean {
    const reactions = room.relations?.getChildEventsForEvent(eventId, "m.annotation", EventType.Reaction);
    const mine = reactions?.getAnnotationsBySender()?.[userId];
    return [...(mine ?? [])].some(
        (event) => !event.isRedacted() && event.status !== EventStatus.NOT_SENT && isRepostReaction(event, eventId),
    );
}

function discardUnsentRepostReaction(client: MatrixClient, roomId: string, eventId: string): void {
    const room = client.getRoom(roomId);
    for (const event of room?.getPendingEvents() ?? []) {
        if (event.status === EventStatus.NOT_SENT && isRepostReaction(event, eventId)) {
            client.cancelPendingEvent(event);
        }
    }
}

/** Sends a 🔁 m.reaction (m.annotation) to the given event — see sendRepost's own doc. */
export async function sendRepostReaction(client: MatrixClient, roomId: string, eventId: string): Promise<void> {
    await client.sendEvent(roomId, "m.reaction" as any, {
        "m.relates_to": {
            rel_type: "m.annotation",
            event_id: eventId,
            key: "🔁",
        },
    });
}

/**
 * Cross-posts a reply into the replying user's own profile room, per MSC4501's "Cross-posting a
 * reply to your profile" section: an ordinary m.social.post with an org.matrix.msc4501.social.
 * relates_to block (rel_type: org.matrix.msc4501.social.reply) pointing at the post being replied
 * to. This is purely for feed visibility — the real in-thread reply is the separate m.thread-
 * related event sendComment sends into the room the reply was actually made in; this cross-post is
 * never used for thread aggregation or reaction counts.
 */
export async function crossPostReplyToProfile(
    client: MatrixClient,
    profileRoomId: string,
    body: string,
    repliedTo: RepostContent,
    formattedBody?: string,
): Promise<void> {
    const via = roomViaFor(client, repliedTo.room_id);
    const content: Record<string, unknown> = {
        body,
        msgtype: "m.text",
        ...(formattedBody ? { format: "org.matrix.custom.html", formatted_body: formattedBody } : { format: "plain" }),
    };
    // A "⤵️ Reply to X's post:" line for clients without MSC4501, as the bridges' cross-posted replies have.
    if (postsAreRoomMessages()) addReplyFallback(content, { ...repliedTo, via });
    content[MSC4501_RELATES_TO_KEY] = {
        rel_type: MSC4501_REL_TYPE_REPLY,
        event_id: repliedTo.event_id,
        room_id: repliedTo.room_id,
        ...(via.length ? { via } : {}),
        sender: repliedTo.sender,
        ...(repliedTo.displayname ? { displayname: repliedTo.displayname } : {}),
        content: repliedTo.content,
    };
    await sendPostEvent(client, profileRoomId, content);
}

/**
 * Sends a 👍 reaction (m.reaction / m.annotation) to the given event.
 */
export async function sendLike(client: MatrixClient, roomId: string, eventId: string): Promise<void> {
    await client.sendEvent(roomId, "m.reaction" as any, {
        "m.relates_to": {
            rel_type: "m.annotation",
            event_id: eventId,
            key: "👍",
        },
    });
    void sendPostReadReceipt(client, roomId, eventId);
}

/**
 * Undoes a previously-sent 👍 reaction by redacting it.
 */
export async function undoLike(client: MatrixClient, roomId: string, reactionEventId: string): Promise<void> {
    await client.redactEvent(roomId, reactionEventId);
}

// ---------------------------------------------------------------------------
// Follow / Unfollow
// ---------------------------------------------------------------------------

export async function followRoom(client: MatrixClient, roomIdOrAlias: string, via?: string[]): Promise<void> {
    await client.joinRoom(roomIdOrAlias, via?.length ? { viaServers: via } : undefined);
}

export async function unfollowRoom(client: MatrixClient, roomId: string): Promise<void> {
    await client.leave(roomId);
    // Unlike joinRoom/knockRoom (whose promises effectively wait for the next sync to confirm the
    // new membership before resolving - see SyncApi.createRoom), client.leave() is a bare REST call
    // with no local echo of its own: it resolves the instant the server responds 200, well before
    // the room's own local membership actually updates via the next /sync. Since Social deliberately
    // stays on the room's own page after leaving (rather than navigating away like stock Element's
    // leaveRoomBehaviour does), a button reading this room's membership would otherwise sit showing
    // stale "Leave" text until whenever the next sync happens to land. Applying the update locally
    // ourselves is what makes it change immediately instead.
    client.getRoom(roomId)?.updateMyMembership(KnownMembership.Leave);
    // A separate, already-in-flight sync response (started before this leave) can still land with
    // the pre-leave membership and silently revert the line just above - see pendingRoomLeave.ts.
    markPendingLeave(roomId);
}
