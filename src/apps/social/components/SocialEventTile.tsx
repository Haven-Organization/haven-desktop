/*
 * Social Overlay — SocialEventTile
 *
 * Renders a single social post as a bordered card.
 * Features: file embedding, URL preview, "..." menu with event source viewer,
 * like (👍 m.reaction), reply, and repost actions.
 * Clicking the card body navigates to the thread view (when onViewThread is set).
 */

import React, { type JSX, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
    MatrixEvent,
    type Relations,
    RelationsEvent,
    type Room,
    type MatrixClient,
    type Membership,
    EventType,
    MsgType,
    JoinRule,
    RoomEvent,
    MatrixEventEvent,
} from "matrix-js-sdk/src/matrix";
import { M_POLL_START } from "matrix-js-sdk/src/@types/polls";
import { KnownMembership, type EncryptedFile, type MediaEventInfo } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";
import {
    ReplyIcon,
    RestartIcon,
    EditIcon,
    HelpSolidIcon,
    CheckCircleSolidIcon,
    ErrorSolidIcon,
    BlockIcon,
} from "@vector-im/compound-design-tokens/assets/web/icons";
import { Tooltip } from "@vector-im/compound-web";
import {
    EventContentBodyView,
    LINKIFIED_DATA_ATTRIBUTE,
    useCreateAutoDisposedViewModel,
} from "@element-hq/web-shared-components";

import MemberAvatar from "../../../../element-web/apps/web/src/components/views/avatars/MemberAvatar";
import BaseAvatar from "../../../../element-web/apps/web/src/components/views/avatars/BaseAvatar";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { sanitizeHtmlText } from "../../../../element-web/apps/web/src/HtmlUtils";
import Modal from "../../../../element-web/apps/web/src/Modal";
import ImageView from "../../../../element-web/apps/web/src/components/views/elements/ImageView";
import QuestionDialog from "../../../../element-web/apps/web/src/components/views/dialogs/QuestionDialog";
import ErrorDialog from "../../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import MessageEditHistoryDialog from "../../../../element-web/apps/web/src/components/views/dialogs/MessageEditHistoryDialog";
import BaseDialog from "../../../../element-web/apps/web/src/components/views/dialogs/BaseDialog";
import {
    getPerMessageProfile,
    getPerMessageProfileFromContent,
    resolvePerMessageAvatarUrl,
} from "../../../../element-web/apps/web/src/utils/PerMessageProfile";
import DialogButtons from "../../../../element-web/apps/web/src/components/views/elements/DialogButtons";
import {
    SiblingVideoPipButtons,
} from "../../../../element-web/apps/web/src/components/views/elements/MediaPipButtons";
import { PipOriginContext } from "../../../../element-web/apps/web/src/contexts/PipOriginContext";
import { pipOriginOf } from "../../../../element-web/apps/web/src/stores/MediaPipStore";
import {
    useContextMenu,
    toRightOf,
    aboveRightOf,
} from "../../../../element-web/apps/web/src/components/structures/ContextMenu";
import { inlineImageFromTarget } from "../../../../element-web/apps/web/src/utils/inlineImage";
import { type AddToPackImage } from "../../../../element-web/apps/web/src/components/views/dialogs/AddToPackDialog";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { type ViewRoomPayload } from "../../../../element-web/apps/web/src/dispatcher/payloads/ViewRoomPayload";
import { EventContentBodyViewModel } from "../../../../element-web/apps/web/src/viewmodels/message-body/EventContentBodyViewModel";
import MessageEvent from "../../../../element-web/apps/web/src/components/views/messages/MessageEvent";
import { decryptFile } from "../../../../element-web/apps/web/src/utils/DecryptFile";
import RoomContext from "../../../../element-web/apps/web/src/contexts/RoomContext";
import { SDKContextClass } from "../../../../element-web/apps/web/src/contexts/SDKContextClass";
import {
    tryTransformPermalinkToLocalHref,
    parsePermalink,
    RoomPermalinkCreator,
} from "../../../../element-web/apps/web/src/utils/permalinks/Permalinks";
import {
    MSC4501_RELATES_TO_KEY,
    MSC4501_REL_TYPE_REPOST,
    MSC4501_REL_TYPE_REPLY,
    MSC4501_BODY_KEY,
    MSC4501_FORMATTED_BODY_KEY,
    isSocialPostEventType,
} from "../utils/room-classifier";
import {
    repostedOriginal,
    resolveNestedRepost,
    showsMiddleRepostBody,
    showsMiddleRepostMedia,
    withoutWrapperOnlyFields,
} from "../utils/nestedRepost";
import { postPermalink } from "../utils/postFallback";
import { RepostForgeryDialog, type RepostForgeryChoice } from "./RepostForgeryDialog";
import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import {
    resolvePostBody,
    resolvePostBodyString,
    hasEmptyPostBodyOverrides,
    hasPostBodyOverride,
    hasPostBodyOverrideField,
} from "../utils/postBody";
import { postAuthorDisplayName, type RepostContent, sendRepost, sendPostReadReceipt } from "../utils/social-actions";
import { tryRouteSocialPermalink } from "../utils/permalinkRouting";
import { onPostReactionsLoaded } from "../utils/postReactions";
import { useDirectReplyCount } from "../utils/threadReplies";
import { baseEmoji, combinedCount, countNewerThan, useMatrixReposters, usePostCounts } from "../utils/postCounts";
import { holdScrollPosition } from "../utils/holdScrollPosition";
import { calculateRoomVia } from "../../../../element-web/apps/web/src/utils/permalinks/Permalinks";
import { useProfileRoomLink } from "../utils/useProfileRoomLink";
import { useLiveUserProfile } from "../utils/liveUserProfile";
import { useVerifiedHandle } from "../utils/profileConnections";
import { ExternalHandleIcon } from "./ExternalHandleIcon";
import { SocialMediaFrame } from "./SocialMediaFrame";
import { RichEmbed, useRichEmbedTarget } from "../../../../element-web/apps/web/src/components/views/messages/RichEmbed";
import { WebxdcGame } from "../../../../element-web/apps/web/src/components/views/messages/WebxdcGame";
import { isGameFile } from "../../../../element-web/apps/web/src/utils/flash";
import { stripReplyFallback } from "../utils/reply-fallback";
import {
    PostRelationHeaderLine,
    inReplyToText,
    type EmbeddedRelationPreview,
} from "./PostRelationHeaderLine";
import SocialMessageContextMenu from "./SocialMessageContextMenu";
import { MessageTranslation } from "../../framework/translation/MessageTranslation";
import { mentionsAsNames } from "../../framework/translation/mentionNames";
import {
    getFormattedDisplayNameHtml,
    getMemberFormattedDisplayNameHtml,
    renderFormattedDisplayName,
} from "../../framework/formattedDisplayName/formattedDisplayName";
import { EditPostDialog } from "./EditPostDialog";
import { canEditPost } from "../utils/postEdit";
import { _t } from "../../../../element-web/apps/web/src/languageHandler";
import { GalleryFiles } from "../../framework/gallery/GalleryBody";
import { getGalleryItems, hasSameGalleryFiles, isGalleryMsgtype, isVisual } from "../../framework/gallery/galleryContent";
import { GalleryGrid } from "../../framework/gallery/GalleryGrid";
import { LikeButton } from "./LikeButton";
import { ReactButton } from "./ReactButton";
import { ReplyComposerDialog } from "./ReplyComposerDialog";
import { postAuthorName } from "../utils/postAuthorName";
import { RepostDialog } from "./RepostDialog";
import { SocialReactionsRow, getPostReactions } from "./SocialReactionsRow";
import { getReactionGroups } from "../../../../element-web/apps/web/src/components/views/rooms/EventTile/ReactionsRowAdapter";
import { type PostAttachmentFile } from "../utils/stagedSticker";

interface Props {
    event: MatrixEvent;
    room: Room;
    isLiked: boolean;
    /** Whether this user already has a 🔁 reaction on this post — highlights the Repost button. */
    isReposted: boolean;
    replyCount: number;
    /** When true, hides the room name link in the sender row (used for own-profile posts). */
    hideRoomName?: boolean;
    /** When provided, clicking the post card body navigates to the thread view. */
    onViewThread?: (event: MatrixEvent, room: Room) => void;
    onRoomClick?: (roomId: string) => void;
    /** When provided, clicking the sender's name (or a user pill in the body) navigates to their
     *  Social profile room, or a placeholder page if they haven't linked one — never opens the
     *  stock RightPanel. */
    onViewUser?: (userId: string) => void;
    /** When provided, clicking the sender's avatar opens the stock member-info RightPanel for them
     *  (scoped to this post's own room), instead of onViewUser's Social-profile navigation - the
     *  same distinction stock Element draws between clicking a name vs. an avatar. */
    onOpenUserPanel?: (userId: string, room: Room) => void;
    onLike?: () => Promise<void>;
    onReply?: (body: string, file?: PostAttachmentFile) => Promise<void>;
    /** Navigates to the Social app's own Profile tab — used by the Boost button's "you don't have
     *  a profile room yet" warning. */
    onNavigateToProfile?: () => void;
    /**
     * Bumped by useBackfillSocialRooms once a room's membership finishes loading. Used only as
     * the `key` of the message body below, so pills (which resolve member data once on mount, see
     * usePermalinkMember) remount and re-resolve once membership is available. Deliberately scoped
     * to just that div, not the whole tile — keying the whole article here would remount the media
     * (image/video/audio) on every membership load, killing playback and flickering the feed.
     */
    pillsGeneration?: number;
    /** Shows the full date/time instead of the usual shortened relative one (e.g. "2h", "Jul 8") -
     *  set by SocialPostView on the focused post only (never an ancestor, even the thread root),
     *  which is singular enough in a thread view to warrant the exact time up front rather than
     *  making it hover-only. Every timestamp gets the full date/time as a hover tooltip regardless
     *  of this prop. */
    forceFullTimestamp?: boolean;
    /** Plays a brief background flash-fade (mirrors Element's own permalink highlight in the
     *  normal room timeline) - set by SocialPostView when the focused post was arrived at via a
     *  direct/external link rather than regular in-app navigation. */
    isHighlighted?: boolean;
    /** Strips the card look (border, rounded corners, own background) down to a plain edge-to-edge
     *  row - set by SocialPostView for every tile in a thread view (ancestors, focused post,
     *  replies), which draws its own connecting lines/dividers between tiles instead (see
     *  SocialPostView.tsx). Every other render site (Feed, room view, profile) leaves this unset
     *  and keeps the normal bordered card. */
    flat?: boolean;
    /** Marks this as THE post the whole thread view is centered on (never an ancestor or reply) -
     *  set by SocialPostView on the focused post's own tile only, same one that gets
     *  forceFullTimestamp. Two effects: (1) suppresses the normal onViewThread-driven
     *  click-to-open-this-post cursor/hover/click on the tile's own body, since it's already what's
     *  being viewed - inner elements that link to a *different* post (an in-reply-to line, an
     *  embedded repost/quote card) stay fully clickable, unaffected by this; (2) cancels `flat`'s
     *  own content indent (see .social_EventTile--flat) - the focused tile has no full-height
     *  connecting line running behind its content, only a short stub reaching into its own avatar
     *  (see SocialPostView's &_focusedWrap--connected), so nothing needs clearing and it can use
     *  the tile's full width, matching how the X/Twitter reference this design is modelled on
     *  treats the selected post. */
    isFocused?: boolean;
    /** Search terms to highlight in the post body - set by the Search section's Posts tab from
     *  the server's own search highlights. */
    highlights?: string[];
}

/** The files of a gallery post, or of a reposted or quoted one. Nothing for any other post. */
function PostGallery({
    event,
    content,
    roomContext,
}: {
    event: MatrixEvent;
    content: Record<string, any> | undefined;
    roomContext: React.ContextType<typeof RoomContext>;
}): JSX.Element | null {
    const items = getGalleryItems(event, content ?? {});
    if (!items.length) return null;
    return (
        <div className="social_EventTile_mediaWrap haven_GalleryBody">
            <GalleryGrid items={items.filter(isVisual)} alwaysVisible />
            {items.some((item) => !isVisual(item)) && (
                <div onClick={(e) => e.stopPropagation()}>
                    <RoomContext.Provider value={roomContext}>
                        <GalleryFiles items={items} />
                    </RoomContext.Provider>
                </div>
            )}
        </div>
    );
}

/** Returns the mx_Username_color{n} class for a Matrix user ID. */
function colorClassForId(id: string): string {
    const n = id.split("").reduce((s: number, c: string) => s + c.charCodeAt(0), 0) % 6 + 1;
    return `mx_Username_color${n}`;
}

/** Genuine, unexpected failure (network error, server rejected the request outright) - not an
 *  access-restriction case, those get their own modals below (see resolveAndOpenPost). */
function showCannotPreviewError(): void {
    Modal.createDialog(ErrorDialog, {
        title: "Can't open this post",
        description: "Something went wrong trying to open this post.",
    });
}

/** Fetches an event directly from the server, retrying a few times with a short delay before
 *  giving up. Right after joining a room whose full history your own homeserver hadn't already
 *  backfilled from federation (the common case for a knock-only room you weren't a member of a
 *  moment ago), a single fetchRoomEvent call for an older event can genuinely fail - not because
 *  the event doesn't exist or you lack access, but because your homeserver's own copy of that
 *  room's history is still catching up. Confirmed live: the exact same call that failed
 *  immediately after an auto-accepted knock succeeded fine moments later with no other change -
 *  this is what was silently swallowing "auto-accepted the follow request, but never opened the
 *  post" even after the event genuinely existed and was fetchable. */
async function fetchRoomEventWithRetry(
    client: MatrixClient,
    roomId: string,
    eventId: string,
    attempts = 5,
    delayMs = 1000,
): Promise<MatrixEvent> {
    for (let attempt = 1; ; attempt++) {
        try {
            return new MatrixEvent(await client.fetchRoomEvent(roomId, eventId));
        } catch (err) {
            if (attempt >= attempts) throw err;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
    }
}

/** "This profile is private" - invite-only/restricted rooms, or a summary request the server
 *  refused outright (same "can't tell, so treat it as private" fallback resolveProfileRoom uses).
 *  Exported for permalinkRouting.ts's own consuming side - see resolveAndOpenPost's own export. */
export function showPrivateProfileModal(): void {
    Modal.createDialog(QuestionDialog, {
        title: "Private profile",
        description: "This user's profile is private.",
        button: "OK",
        hasCancelButton: false,
        onFinished: () => {},
    });
}

/** Whatever the room summary (MSC3266) actually gave us - avatar/name/member count where present,
 *  nothing invented. Shared by the join-to-follow and knock-to-follow modals below. */
function RoomSummaryPreview({
    client,
    name,
    avatarUrl,
    numJoinedMembers,
}: {
    client: MatrixClient;
    name?: string;
    avatarUrl?: string;
    numJoinedMembers?: number;
}): JSX.Element {
    const httpAvatarUrl = avatarUrl ? client.mxcUrlToHttp(avatarUrl, 40, 40, "crop") : null;
    return (
        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "12px" }}>
            <BaseAvatar name={name ?? "?"} idName={name} url={httpAvatarUrl ?? undefined} size="40px" />
            <div>
                <div style={{ fontWeight: 600 }}>{name ?? "Unknown"}</div>
                {typeof numJoinedMembers === "number" && (
                    <div style={{ fontSize: "0.85em", opacity: 0.7 }}>
                        {numJoinedMembers} {numJoinedMembers === 1 ? "follower" : "followers"}
                    </div>
                )}
            </div>
        </div>
    );
}

/** "You need to follow this profile to see this post" - shown once a peek attempt has already
 *  failed for what turned out to be a public (but not world-readable, so unpeekable) room.
 *  Confirming joins the room, then navigates to the post the user originally clicked. */
function showJoinToFollowModal(
    client: MatrixClient,
    roomId: string,
    eventId: string,
    fallbackEvent: MatrixEvent | undefined,
    onViewThread: (event: MatrixEvent, room: Room) => void,
    summary: { name?: string; avatar_url?: string; num_joined_members?: number },
    via?: string[],
    // Haven: lets the action-gating modals below (reply/repost/like on a peeked post) reuse this
    // same join-then-open flow with their own wording instead of duplicating it - the join/fetch/
    // navigate mechanics are identical either way, only the copy explaining *why* differs.
    copyOverride?: { title: string; bodyText: string },
): void {
    Modal.createDialog(QuestionDialog, {
        title: copyOverride?.title ?? "Follow to see this post",
        description: (
            <>
                <RoomSummaryPreview
                    client={client}
                    name={summary.name}
                    avatarUrl={summary.avatar_url}
                    numJoinedMembers={summary.num_joined_members}
                />
                <p>{copyOverride?.bodyText ?? "You need to follow this profile to see its posts."}</p>
            </>
        ),
        button: "Follow",
        onFinished: (ok?: boolean) => {
            if (!ok) return;
            void (async () => {
                try {
                    // Haven: without viaServers, joining a room this homeserver hasn't already
                    // federated with (the common case for a repost/cross-reply pointing at a room
                    // the viewer has never interacted with before) fails outright - see
                    // resolveAndOpenPost's own doc on threading `via` through for the full story.
                    await client.joinRoom(roomId, { viaServers: via });
                } catch {
                    showCannotPreviewError();
                    return;
                }
                const room = client.getRoom(roomId);
                if (!room) return;
                // Same fallback as resolveAndOpenPost's own branches for the identical reason - a
                // freshly-joined room's initial sync doesn't necessarily reach back far enough to
                // include this specific (possibly older) event.
                let resolvedEvent = room.findEventById(eventId) ?? fallbackEvent;
                if (!resolvedEvent) {
                    try {
                        resolvedEvent = await fetchRoomEventWithRetry(client, roomId, eventId);
                    } catch {
                        // Genuinely couldn't resolve it even with retries - nothing left to do.
                    }
                }
                if (resolvedEvent) onViewThread(resolvedEvent, room);
            })();
        },
    });
}

/** "You must request to follow this profile before you can see their posts" - shown for a
 *  knock-only room. Confirming sends the knock; there's nowhere to navigate to yet since access
 *  isn't granted until the profile's owner accepts it. */
interface KnockToFollowDialogProps {
    client: MatrixClient;
    roomId: string;
    eventId: string;
    fallbackEvent: MatrixEvent | undefined;
    onViewThread: (event: MatrixEvent, room: Room) => void;
    summary: { name?: string; avatar_url?: string; num_joined_members?: number };
    onFinished: () => void;
    via?: string[];
    // Haven: see showJoinToFollowModal's own copyOverride doc - same reasoning, reused here for the
    // action-gating modals (reply/repost/like on a peeked post).
    copyOverride?: { bodyText: string };
}

/** Stays open through the whole knock, rather than closing immediately like a plain QuestionDialog
 *  would - that was the actual bug behind "Send Follow Request doesn't seem to send a knock": the
 *  request itself worked, but the dialog closing instantly with no visible before/after gave no way
 *  to tell it had done anything at all. Also watches for this exact room's invite arriving while
 *  the dialog is still open (i.e. the profile owner accepts the request) and auto-joins straight to
 *  the post that was originally clicked, rather than leaving the user to notice and click through
 *  it themselves. */
function KnockToFollowDialog({
    client,
    roomId,
    eventId,
    fallbackEvent,
    onViewThread,
    summary,
    onFinished,
    via,
    copyOverride,
}: KnockToFollowDialogProps): JSX.Element {
    const [state, setState] = useState<"idle" | "sending" | "sent" | "accepting" | "error">("idle");
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    // Guards acceptAndOpen against running twice in parallel - both the mount check and the
    // membership listener below can independently decide to run it (e.g. the invite arrives in the
    // instant between mount and the listener attaching).
    const acceptingRef = useRef(false);

    // Joins, resolves the originally-clicked event, navigates to it, and closes the dialog. Shared
    // by both an invite that's already there the moment this dialog opens (see the mount effect
    // below - a knock_restricted room a bridge/appservice or the server's own restricted-room logic
    // can auto-invite for before the user ever clicks anything, or a leftover invite from an
    // earlier attempt) and one that arrives later while it's still open.
    const acceptAndOpen = useCallback(async () => {
        if (acceptingRef.current) return;
        acceptingRef.current = true;
        setState("accepting");
        try {
            await client.joinRoom(roomId, { viaServers: via });
        } catch {
            acceptingRef.current = false;
            return; // stay on the current state - the invite is still there to act on manually
        }
        const joinedRoom = client.getRoom(roomId);
        if (!joinedRoom) return;
        // A freshly-joined room's initial sync-provided timeline doesn't necessarily reach back far
        // enough to include the specific (possibly old) event being followed to see in the first
        // place - findEventById alone silently missing it here is exactly what used to leave the
        // user "auto-accepted, but not taken to the post" once the owner approved the request.
        // fetchRoomEventWithRetry gets it directly from the server instead of only trusting what's
        // already synced locally - see its own doc for why this specifically needs retries, not
        // just one fallback attempt.
        let targetEvent = joinedRoom.findEventById(eventId) ?? fallbackEvent;
        if (!targetEvent) {
            try {
                targetEvent = await fetchRoomEventWithRetry(client, roomId, eventId);
            } catch {
                // Genuinely couldn't resolve it even with retries - still finish below so the
                // dialog doesn't stay stuck open forever; the user is just left on whatever page
                // they were already on instead of jumping to the post.
            }
        }
        if (targetEvent) onViewThread(targetEvent, joinedRoom);
        onFinished();
    }, [client, roomId, eventId, fallbackEvent, onViewThread, onFinished, via]);

    // Listens for the whole lifetime of the dialog, not just once state reaches "sent" - a real
    // ghost/bot account can approve a knock near-instantly, sometimes fast enough that the invite
    // (and this same MyMembership event) arrives before knockRoom() below has even finished
    // resolving, let alone before a listener gated on state==="sent" would attach. An event emitter
    // never redelivers to a listener that wasn't attached yet when it fired - gating this on state
    // meant that race could silently miss the invite forever, leaving the dialog stuck on "Follow
    // Request Sent" even though the invite had already come and gone. Listening unconditionally
    // from mount removes that gap entirely - there is no window where an arriving invite isn't
    // being watched for. Also covers an invite that's already sitting there the moment this dialog
    // opens at all (checked directly on mount, not just via the listener, since the listener alone
    // can't retroactively catch something that already happened before mount) - e.g. a
    // knock_restricted room where the server's own restricted-room membership rules (or a
    // bridge/appservice's automation) auto-invite before the user ever clicks Send Follow Request,
    // or a leftover invite from an earlier, not-fully-completed attempt.
    useEffect(() => {
        if (client.getRoom(roomId)?.getMyMembership() === KnownMembership.Invite) {
            void acceptAndOpen();
        }
        const onMyMembership = (room: Room, membership: Membership): void => {
            if (room.roomId !== roomId || membership !== KnownMembership.Invite) return;
            void acceptAndOpen();
        };
        client.on(RoomEvent.MyMembership, onMyMembership);
        return () => {
            client.off(RoomEvent.MyMembership, onMyMembership);
        };
    }, [client, roomId, acceptAndOpen]);

    const handleSend = useCallback(async () => {
        setState("sending");
        try {
            await client.knockRoom(roomId, { viaServers: via });
        } catch (err) {
            // A knock rejected specifically because you're already invited (see the listener
            // effect's own doc for how that can happen even on a genuinely first attempt) isn't a
            // real failure - accept the invite that's already there instead of showing an error.
            if (client.getRoom(roomId)?.getMyMembership() === KnownMembership.Invite) {
                void acceptAndOpen();
                return;
            }
            setState("error");
            setErrorMessage(err instanceof Error ? err.message : "Failed to send follow request");
            return;
        }
        // Same instant-bot race as the listener above: the invite (and this account's own
        // membership update) can already be sitting here by the time knockRoom() itself finishes
        // resolving, before this component has re-rendered with state "sent" and before the
        // listener would otherwise be the one to notice. Check directly rather than assume the
        // listener will always get there first.
        if (client.getRoom(roomId)?.getMyMembership() === KnownMembership.Invite) {
            void acceptAndOpen();
            return;
        }
        setState("sent");
    }, [client, roomId, acceptAndOpen, via]);

    const busy = state === "sending" || state === "sent" || state === "accepting";
    const primaryLabel =
        state === "accepting"
            ? "Opening…"
            : state === "sent"
              ? "Follow Request Sent"
              : state === "sending"
                ? "Sending…"
                : "Send Follow Request";

    return (
        <BaseDialog className="mx_QuestionDialog" onFinished={onFinished} title="Follow request required" contentId="mx_Dialog_content">
            <div className="mx_Dialog_content" id="mx_Dialog_content">
                <RoomSummaryPreview
                    client={client}
                    name={summary.name}
                    avatarUrl={summary.avatar_url}
                    numJoinedMembers={summary.num_joined_members}
                />
                <p>{copyOverride?.bodyText ?? "You must request to follow this profile before you can see their posts."}</p>
                {state === "error" && errorMessage && <p className="social_Error">{errorMessage}</p>}
            </div>
            <DialogButtons
                primaryButton={primaryLabel}
                onPrimaryButtonClick={() => void handleSend()}
                primaryDisabled={busy}
                cancelButton="Cancel"
                onCancel={onFinished}
                disabled={busy}
            />
        </BaseDialog>
    );
}

function showKnockToFollowModal(
    client: MatrixClient,
    roomId: string,
    eventId: string,
    fallbackEvent: MatrixEvent | undefined,
    onViewThread: (event: MatrixEvent, room: Room) => void,
    summary: { name?: string; avatar_url?: string; num_joined_members?: number },
    via?: string[],
    copyOverride?: { bodyText: string },
): void {
    Modal.createDialog(KnockToFollowDialog, {
        client,
        roomId,
        eventId,
        fallbackEvent,
        onViewThread,
        summary,
        via,
        copyOverride,
    });
}

/**
 * Shared by every "click through to a repost/boost/cross-posted reply's original" site (the repost
 * card, the quoted-reply card, and their two text-link indicators above them). Tries a peek first
 * (covers the common "public and world-readable" case with no interruption, same approach
 * resolveProfileRoom uses) - only once that fails does it fetch the room summary to work out which
 * of the three modals above (or a genuine error) actually applies.
 */
/** Exported for permalinkRouting.ts's own consuming side (SocialHomeView's pendingViewPost mount
 *  effect) - the same peek/join/knock/private resolution a repost/cross-reply header line's click
 *  already needs applies equally to "a matrix.to link to this room was clicked from outside Social
 *  entirely, and the room turned out to be a Social one." */
export function resolveAndOpenPost(
    client: MatrixClient,
    roomId: string,
    eventId: string,
    fallbackEvent: MatrixEvent | undefined,
    onViewThread: (event: MatrixEvent, room: Room) => void,
    // Haven: the repost/reply relation's own `via` server list (MSC4501's relates_to.via) -
    // without it, a room this homeserver hasn't already federated with (the common case for a
    // repost pointing somewhere the viewer has never interacted with) can't be resolved at all:
    // getRoomSummary genuinely can't find it (MSC3266's summary endpoint needs via hints to reach
    // an unknown room over federation), so this fell straight through to "Private profile" even
    // for a room that's actually public/world-readable - confirmed live, a room with join_rule
    // "knock" and no local membership showed "This user's profile is private" instead of the
    // correct follow-request prompt purely because the summary lookup itself failed unresolved.
    // peekInRoom has no via parameter at all (a hard limitation of the legacy initialSync endpoint
    // it's built on - see its own call below), so this can't make a genuinely-unknown room
    // directly peekable without any click; what it *can* fix is correctly identifying such a room
    // as public/knockable/etc. instead of wrongly private, and letting Follow/Send Request
    // actually succeed once clicked (joinRoom/knockRoom take the same via hints below).
    via?: string[],
): void {
    void (async () => {
        const existingRoom = client.getRoom(roomId);
        if (existingRoom?.getMyMembership() === KnownMembership.Join) {
            // findEventById alone silently failing here - and this whole function just giving up
            // right after, with no fallback and no further attempt - is the actual bug behind
            // "brought to the room, but never opened the post" even for an already-joined room:
            // an older post can genuinely be outside this client's locally-synced timeline window
            // without the room itself being unavailable in any way. fetchRoomEventWithRetry (same
            // fallback the knock flow below already needed for the identical reason) gets it
            // directly from the server instead of quietly stopping here.
            let targetEvent = existingRoom.findEventById(eventId) ?? fallbackEvent;
            if (!targetEvent) {
                try {
                    targetEvent = await fetchRoomEventWithRetry(client, roomId, eventId);
                } catch {
                    // Genuinely couldn't resolve it even with retries - nothing left to do.
                }
            }
            if (targetEvent) onViewThread(targetEvent, existingRoom);
            return;
        }

        try {
            await client.peekInRoom(roomId);
            const room = client.getRoom(roomId);
            if (room) {
                // World-readable is independent of join_rule — a knock(_restricted) room can still
                // be peeked and read even though actually following it needs a request. Used to
                // route knockable rooms through the knock modal here instead, blocking reading
                // behind "Follow Request required" even when the peek had already worked; now we
                // just show the post like any other peekable room, the same way SocialRoomView
                // already lets a peeked knock room's posts be browsed with an inline follow-request
                // button rather than a blocking modal.
                //
                // Haven: client.peekInRoom() above populates this room from the legacy
                // /rooms/{id}/initialSync endpoint (SyncApi.peek -> client.roomInitialSync - see its
                // own via-parameter doc above for another of that endpoint's gaps), not a normal
                // /sync. Confirmed live: that endpoint can hand back an event with content fields
                // genuinely missing that the same event_id has once the room is actually joined and
                // reached via /sync instead - a thread reply's m.relates_to silently absent while
                // peeked, present after joining, same event. room.findEventById below would happily
                // return that incomplete local copy (it's non-null, so the old `?? fallback` /
                // fetch-only-if-missing ordering never reached the server at all), which is what
                // broke "View Source"/thread-reply context for a peeked, not-yet-joined viewer.
                // fetchRoomEventWithRetry hits GET /rooms/{id}/event/{id} instead - an actively
                // maintained endpoint, not the deprecated initialSync one - so it's tried first here;
                // the peeked local copy is only a fallback if that direct fetch genuinely fails.
                let targetEvent: MatrixEvent | undefined;
                try {
                    targetEvent = await fetchRoomEventWithRetry(client, roomId, eventId);
                } catch {
                    targetEvent = room.findEventById(eventId) ?? fallbackEvent;
                }
                if (targetEvent) {
                    onViewThread(targetEvent, room);
                    return;
                }
            }
        } catch {
            // Not public-and-world-readable (or genuinely not accessible at all) - fall through to
            // the summary-based resolution below to work out which is actually the case.
        }

        let summary;
        try {
            summary = await client.getRoomSummary(roomId, via);
        } catch {
            showPrivateProfileModal();
            return;
        }
        const joinRule = summary.join_rule as unknown as string | undefined;

        if (joinRule === JoinRule.Public) {
            showJoinToFollowModal(client, roomId, eventId, fallbackEvent, onViewThread, summary, via);
        } else if (joinRule === JoinRule.Knock || joinRule === "knock_restricted") {
            showKnockToFollowModal(client, roomId, eventId, fallbackEvent, onViewThread, summary, via);
        } else {
            showPrivateProfileModal();
        }
    })();
}

/** "An invite is required to reply to/repost/like this post" - the one case among
 *  showActionRequiresFollowModal's three branches with no self-serve action at all (an invite-only
 *  room can't be knocked on or freely joined), so this is purely informational, same shape as
 *  showPrivateProfileModal above but worded for the specific action that was attempted rather than
 *  generically about viewing the profile. */
function showInviteRequiredModal(actionText: string): void {
    Modal.createDialog(QuestionDialog, {
        title: "Invite required",
        description: <p>An invite is required to {actionText} this post.</p>,
        button: "OK",
        hasCancelButton: false,
        onFinished: () => {},
    });
}

/**
 * Shown when Reply/Repost/Like is clicked on a post in a room the viewer is only peeking (not
 * actually joined) - reachable by opening someone's profile without following them first, or by
 * clicking a repost card that points at a room the viewer has never joined. All three of those
 * actions have to land a real event (a threaded reply, a boost's own 🔁 reaction, or the like's 👍
 * reaction) in *this* room, not the viewer's own - unlike a quote-post's own commentary, which
 * always lands in the viewer's own profile room and works regardless (see sendRepost's own
 * membership check in social-actions.ts for that half of this same fix), there's no way to make
 * any of these three actually succeed without first joining or knocking, so this gates the button
 * itself with an explanatory modal instead of letting the click silently fail against the server.
 *
 * Unlike resolveAndOpenPost above, there's no room summary to fetch here - a peeked room is already
 * a real, locally-known Room object with its own join_rule readily available, so this branches on
 * that directly instead of an async MSC3266 lookup. Reuses showJoinToFollowModal/
 * showKnockToFollowModal's own join/knock mechanics via copyOverride rather than duplicating them -
 * only the "why" text differs from the "view this post" flow those were originally built for.
 * onViewThread is a no-op: the viewer is already looking at this exact post, so there's nowhere new
 * to navigate to once joined/knocked - they just click the button again once they can.
 */
export function showActionRequiresFollowModal(
    client: MatrixClient,
    room: Room,
    event: MatrixEvent,
    actionText: string,
): void {
    const eventId = event.getId()!;
    const onViewThread = (): void => {};
    // Cast through unknown, same as resolveAndOpenPost's own join_rule handling above - matrix-js-
    // sdk's JoinRule enum doesn't have a "knock_restricted" member even though it's a real,
    // currently-used join rule string (MSC3787), so a direct JoinRule comparison can't check for it.
    const joinRule = room.getJoinRule() as unknown as string;
    const summary = {
        name: room.name,
        avatar_url: room.getMxcAvatarUrl() ?? undefined,
        num_joined_members: room.getJoinedMemberCount(),
    };
    const via = calculateRoomVia(room);

    if (joinRule === JoinRule.Public) {
        showJoinToFollowModal(client, room.roomId, eventId, event, onViewThread, summary, via, {
            title: "Follow to interact",
            bodyText: `You need to follow this profile to ${actionText} this post.`,
        });
    } else if (joinRule === JoinRule.Knock || joinRule === "knock_restricted") {
        showKnockToFollowModal(client, room.roomId, eventId, event, onViewThread, summary, via, {
            bodyText: `You must be a follower to ${actionText} this post.`,
        });
    } else {
        showInviteRequiredModal(actionText);
    }
}

// ---------------------------------------------------------------------------
// URL preview sub-component (own hooks, own async fetch)
// ---------------------------------------------------------------------------

// Haven: `undefined` = still fetching, `null` = fetched but nothing to show, an object = real
// preview data. Distinct from "no preview" so the loading state below can tell them apart.
type UrlPreviewData = Record<string, unknown> | null;

export function UrlPreview({ url, ts }: { url: string; ts: number }): JSX.Element | null {
    // Haven: YouTube, Twitch, X and direct image/video links can be embedded in the post.
    const embedTarget = useRichEmbedTarget(url);
    if (embedTarget) {
        return (
            <RichEmbed
                url={url}
                target={embedTarget}
                ts={ts}
                renderPreview={(preview) => <UrlPreviewCard url={url} preview={preview} />}
                loading={<UrlPreviewSkeleton />}
                className="social_EventTile_richEmbed"
            />
        );
    }
    return <PlainUrlPreview url={url} ts={ts} />;
}

function PlainUrlPreview({ url, ts }: { url: string; ts: number }): JSX.Element | null {
    const client = useMatrixClientContext();
    const [preview, setPreview] = useState<UrlPreviewData | undefined>(undefined);

    useEffect(() => {
        let active = true;
        setPreview(undefined);
        client
            .getUrlPreview(url, ts)
            .then((data) => {
                if (active) setPreview((data as Record<string, unknown>) ?? null);
            })
            .catch(() => {
                if (active) setPreview(null);
            });
        return () => {
            active = false;
        };
    }, [url, ts, client]);

    // Haven: while `getUrlPreview` is still in flight, render a placeholder shaped like the real
    // preview (thumbnail + title/description/hostname bars) instead of nothing. Posts with a
    // link overwhelmingly do end up with a real preview (github/YouTube/etc. links almost always
    // carry OG data), so this reserves roughly the right amount of space for the common case up
    // front rather than popping the whole block in once the fetch resolves - exactly the class of
    // bug ab7733c2ea already fixed for post images, just for a block whose eventual content isn't
    // known ahead of time instead of one with real w/h metadata to reserve from. Mirrors the real
    // markup's shape (rather than a single fixed-height box) so its natural height already lands
    // close to a real preview's, the same way ReplyChain's own loading skeleton does for quoted
    // messages (_ReplyChain.pcss) - a flat guessed height measurably undershot the real height in
    // practice (72px reserved vs ~109px actually rendered for a title+description+hostname
    // preview), which still left a smaller but real jump on the swap to real content. Confirmed
    // live: without any of this, a link preview resolving while scrolled past it (not uncommon
    // under Virtuoso's overscan, which renders items before they're actually on screen) shifted
    // every post below it and could measurably move the feed's scroll position while the user was
    // still actively scrolling. If the fetch comes back with nothing to show, this collapses away
    // instead - a real height change, but a much rarer one than "every link with OG data" and
    // unavoidable without knowing in advance.
    if (preview === undefined) return <UrlPreviewSkeleton />;
    if (!preview) return null;
    return <UrlPreviewCard url={url} preview={preview} />;
}

function UrlPreviewSkeleton(): JSX.Element {
    return (
        <div className="social_EventTile_urlPreview social_EventTile_urlPreview_loading" aria-hidden="true">
            <div className="social_EventTile_urlPreview_image social_EventTile_urlPreview_loading_bar" />
            <div className="social_EventTile_urlPreview_body">
                <div className="social_EventTile_urlPreview_loading_titleBar social_EventTile_urlPreview_loading_bar" />
                <div className="social_EventTile_urlPreview_loading_descBar social_EventTile_urlPreview_loading_bar" />
                <div className="social_EventTile_urlPreview_loading_descBar social_EventTile_urlPreview_loading_bar" />
                <div className="social_EventTile_urlPreview_loading_hostnameBar social_EventTile_urlPreview_loading_bar" />
            </div>
        </div>
    );
}

function UrlPreviewCard({ url, preview }: { url: string; preview: Record<string, unknown> }): JSX.Element | null {
    const client = useMatrixClientContext();

    const title = typeof preview["og:title"] === "string" ? preview["og:title"].trim() : "";
    const description =
        typeof preview["og:description"] === "string" ? preview["og:description"].trim() : "";
    const ogImage = typeof preview["og:image"] === "string" ? preview["og:image"] : "";
    const httpImageUrl = ogImage ? client.mxcUrlToHttp(ogImage) : null;

    if (!title && !description && !httpImageUrl) return null;

    let hostname = url;
    try {
        hostname = new URL(url).hostname;
    } catch {}

    return (
        <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="social_EventTile_urlPreview"
            onClick={(e) => e.stopPropagation()}
        >
            {httpImageUrl && (
                <img
                    src={httpImageUrl}
                    alt=""
                    className="social_EventTile_urlPreview_image"
                />
            )}
            <div className="social_EventTile_urlPreview_body">
                {title && (
                    <div className="social_EventTile_urlPreview_title">{title}</div>
                )}
                {description && (
                    <div className="social_EventTile_urlPreview_desc">{description}</div>
                )}
                <div className="social_EventTile_urlPreview_hostname">{hostname}</div>
            </div>
        </a>
    );
}

// ---------------------------------------------------------------------------
// "In reply to" indicator — shown when a post has m.in_reply_to
// ---------------------------------------------------------------------------

interface RepliedToIndicatorProps {
    eventId: string;
    room: Room;
    fallbackSender: string | null;
    /** When provided, clicking the indicator navigates to the replied-to post (staying in Social)
     *  instead of just toggling the hover preview below. */
    onViewThread?: (event: MatrixEvent, room: Room) => void;
}

function RepliedToIndicator({ eventId, room, fallbackSender, onViewThread }: RepliedToIndicatorProps): JSX.Element {
    const client = useMatrixClientContext();
    const locallyKnownEvent = room.findEventById(eventId) ?? null;

    // A reply whose target got edited almost immediately after being sent can end up with only
    // its EDIT event ever separately synced locally - the original send itself (the event this
    // eventId actually points at) may never be locally cached at all, even though it's a
    // perfectly real, permanently existing event server-side (see SocialPostView's own identical
    // fetchRoomEvent fallback in findThreadAncestors, for the same underlying reason). Without
    // this, such a reply always showed a bare "reply to" with no name, even though a proper
    // "reply to X's post" was fully derivable - it just needed a targeted fetch.
    const [fetchedEvent, setFetchedEvent] = useState<MatrixEvent | null>(null);
    useEffect(() => {
        setFetchedEvent(null);
        if (locallyKnownEvent) return;
        let cancelled = false;
        client
            .fetchRoomEvent(room.roomId, eventId)
            .then((raw) => {
                if (!cancelled) setFetchedEvent(new MatrixEvent(raw));
            })
            .catch(() => {
                // Best-effort - genuinely inaccessible (e.g. a redacted or cross-room event) falls
                // back to the plain "reply" wording below, same as before this fetch existed.
            });
        return () => {
            cancelled = true;
        };
    }, [client, room, eventId, locallyKnownEvent]);

    const originalEvent = locallyKnownEvent ?? fetchedEvent;
    // originalEvent.sender (a RoomMember) is only ever populated by a timeline actually adding the
    // event to itself - a freestanding fetched event never goes through that, so it's always null
    // here regardless of whether the sender is actually well known. room.getMember() reads the
    // room's own membership state instead, which doesn't depend on this specific event object at
    // all, so it still resolves a real display name rather than falling straight to the raw MXID.
    const senderId = originalEvent?.getSender();
    const sender =
        originalEvent?.sender?.name ?? (senderId ? room.getMember(senderId)?.name : undefined) ?? senderId ?? fallbackSender ?? null;

    return (
        <PostRelationHeaderLine
            icon="↩"
            text={inReplyToText(sender)}
            room={room}
            eventId={eventId}
            onNavigate={(e) => {
                e.preventDefault();
                if (onViewThread && originalEvent) onViewThread(originalEvent, room);
            }}
        />
    );
}

// ---------------------------------------------------------------------------
// "Boosted this" indicator — shown above a boost's embedded repost card, matching
// RepliedToIndicator's style/link behaviour (see there for why a real href + intercepted click).
// ---------------------------------------------------------------------------

interface BoostedIndicatorProps {
    eventId: string;
    roomId: string;
    /** The *original* post's author - not the person who reposted it, who's already named by the
     *  tile's own header right above this line (same reasoning as inReplyToText's own doc). "unknown"
     *  means no real displayname could be resolved (live profile or embedded snapshot) - shows a bare
     *  "reposted" rather than naming a raw MXID in this compact header line. */
    originalSenderName: string;
    /** The embedded content snapshot (repostOf.content in the main render below) - lets the hover
     *  preview work even when the reposted room isn't locally accessible, per PostRelationHeaderLine's
     *  own doc on when hover is/isn't available. */
    embedded?: EmbeddedRelationPreview;
    onViewThread?: (event: MatrixEvent, room: Room) => void;
    /** repostOf.via — see resolveAndOpenPost's own doc for why this needs to reach it. */
    via?: string[];
    /** What the reposted event itself is - "repost" when it's a repost of something else in turn
     *  (see nestedRepostRelation in the main render below), so the line doesn't read as though the
     *  named person authored whatever's ultimately being shown. */
    targetKind?: "post" | "repost";
}

// Haven: exported so BoostedIndicator.test.tsx can cover the "reposted X's post" / "reposted X's repost" wording.
export function BoostedIndicator({
    eventId,
    roomId,
    originalSenderName,
    embedded,
    onViewThread,
    via,
    targetKind = "post",
}: BoostedIndicatorProps): JSX.Element {
    const client = useMatrixClientContext();
    const targetRoom = client.getRoom(roomId) ?? undefined;

    return (
        <PostRelationHeaderLine
            icon="🔁"
            text={
                originalSenderName && originalSenderName !== "unknown" ? (
                    <>
                        reposted <strong>{originalSenderName}</strong>'s {targetKind}:
                    </>
                ) : (
                    "reposted"
                )
            }
            room={targetRoom}
            eventId={eventId}
            embedded={embedded}
            onNavigate={(e) => {
                e.preventDefault();
                if (!onViewThread) return;
                // Boosted content is almost always from a room the viewer hasn't joined - that's
                // the whole point of a boost - see resolveAndOpenPost for the full
                // peek/join/knock/private resolution.
                resolveAndOpenPost(client, roomId, eventId, undefined, onViewThread, via);
            }}
        />
    );
}

// ---------------------------------------------------------------------------
// "Replied to" indicator — shown above a cross-posted reply's quoted-original card (rel_type:
// org.matrix.msc4501.social.reply), matching BoostedIndicator's own style/link behaviour. Distinct
// from RepliedToIndicator above: that one is for the ordinary in-room m.in_reply_to fallback quote,
// this one is for the separate, feed-visibility-only cross-post MSC4501 defines — see
// crossPostReplyToProfile in social-actions.ts.
// ---------------------------------------------------------------------------

interface RepliedToProfileIndicatorProps {
    eventId: string;
    roomId: string;
    originalSenderName: string;
    embedded?: EmbeddedRelationPreview;
    onViewThread?: (event: MatrixEvent, room: Room) => void;
    /** replyCrossPostOf.via — see resolveAndOpenPost's own doc for why this needs to reach it. */
    via?: string[];
}

function RepliedToProfileIndicator({
    eventId,
    roomId,
    originalSenderName,
    embedded,
    onViewThread,
    via,
}: RepliedToProfileIndicatorProps): JSX.Element {
    const client = useMatrixClientContext();
    const targetRoom = client.getRoom(roomId) ?? undefined;

    return (
        <PostRelationHeaderLine
            icon="↩"
            text={inReplyToText(originalSenderName)}
            room={targetRoom}
            eventId={eventId}
            embedded={embedded}
            onNavigate={(e) => {
                e.preventDefault();
                if (!onViewThread) return;
                // Same fix as BoostedIndicator's own onNavigate above - the original post being
                // replied to is often in a room the viewer hasn't joined.
                resolveAndOpenPost(client, roomId, eventId, undefined, onViewThread, via);
            }}
        />
    );
}

// ---------------------------------------------------------------------------
// Repost/cross-post-reply source verification badge - a repost's embedded content
// (repostOfContent/replyCrossPostOfContent) is just a snapshot the REPOSTER wrote into their own
// event; nothing stops them from lying about what the original actually said, or reposting content
// that never existed at all. The only way to know is to fetch the real event from the real room,
// which needs either already being a member or the room allowing peeking - and even then, the
// fetched content has to actually be compared against what's shown, not just fetched.
//
// Verification is user-triggered (click) rather than automatic on every render, specifically
// because client.peekInRoom() replaces the client's single global peek-sync instance per call -
// firing one automatically for every repost card in a feed would have them cancel each other out
// mid-flight, not just be slow. The one exception is autoVerify, used for the single focused post a
// thread view was opened onto (SocialPostView's isFocused tile) - safe there since it's at most one
// card in flight, not a whole feed of them.
// ---------------------------------------------------------------------------

type RepostVerificationState = "unverified" | "verifying" | "verified" | "failed" | "forged";

/** A verification's outcome, with the real post's content when it was found. */
interface RepostVerificationResult {
    state: RepostVerificationState;
    realContent?: Record<string, any>;
}

/** Lets the tile read a repost card's badge and verify it in place (see handleBoost). */
interface RepostVerificationControl {
    state: () => RepostVerificationState;
    verify: () => Promise<RepostVerificationResult>;
}

/** Strips a trailing "Other Attachments:" block some bridges append to a post's *stock*
 *  body/formatted_body when the original had more than one image - Matrix media messages only
 *  carry a single `url`, so the first image becomes the real attachment and any rest get listed as
 *  a text link instead, for clients with no other way to show them. Only ever appears on the stock
 *  fields: the same bridge's own org.matrix.msc4501.social.body/formatted_body override (the
 *  "real", MSC4501-aware caption) omits it entirely, since an MSC4501 client is expected to have a
 *  real way to show the rest instead. That split is exactly what repostContentMatches hits: a
 *  repost's embedded snapshot captures the *override* (no trailer), while re-fetching the real
 *  event returns its stock fields (trailer attached, since it has no override of its own) -
 *  confirmed live against a genuine, unaltered repost that only differed by this exact trailer.
 *  Applied to both sides before comparing so a real edit to the shared caption still gets caught. */
function stripOtherAttachmentsTrailer<T extends { body?: string; formatted_body?: string } | undefined>(
    content: T,
): T {
    if (typeof content?.body !== "string" && typeof content?.formatted_body !== "string") return content;
    const stripped = { ...content };
    if (typeof stripped.body === "string") {
        stripped.body = stripped.body.replace(/\n\nOther Attachments:\n[\s\S]*$/, "");
    }
    if (typeof stripped.formatted_body === "string") {
        stripped.formatted_body = stripped.formatted_body.replace(
            /(?:<br\s*\/?>\s*){2}Other Attachments:[\s\S]*$/i,
            "",
        );
    }
    return stripped;
}

/** Classifies a content's real media kind the same way this file's own rendering logic already
 *  does for the main tile and repost/reply cards (fileMime/repostedMime/quotedMime further down) -
 *  `info`/`file` mimetype first, msgtype only as a fallback when no mimetype is present. Many
 *  ActivityPub bridges never implement m.video/m.audio and send every attachment as `m.file` with
 *  the real type carried only in `info.mimetype` - since this file already renders such a post as
 *  a native video/image player identically to one sent with the "correct" msgtype, verification
 *  comparing raw msgtype strings was stricter than rendering itself, and flagged every such
 *  bridged post's repost as a possible forgery even though the two rendered identically - confirmed
 *  live against a genuine, unaltered `m.file`-with-video-mimetype repost. */
function effectiveMediaKind(
    content: { msgtype?: string; url?: string; file?: { url?: string }; info?: { mimetype?: string } } | undefined,
): string {
    const mimetype = content?.info?.mimetype;
    if (mimetype) return mimetype.split("/")[0] ?? "";
    const url = content?.url ?? content?.file?.url;
    if (!url) return content?.msgtype ?? "";
    return { "m.image": "image", "m.video": "video", "m.audio": "audio" }[content?.msgtype ?? ""] ?? "";
}

/** Compares an embedded repost/reply snapshot against a real fetched event's content, normalizing
 *  both sides the same way (resolvePostBody/stripHavenHeader/stripOtherAttachmentsTrailer) so
 *  legitimate structural differences don't false-positive as forgery. Only compares the fields that
 *  actually matter for "does this say/show what the card claims" - body, formatted_body, media
 *  kind, and the media reference - not a full deep-equal, since unrelated metadata drifting apart
 *  isn't a sign of tampering.
 *
 *  `contentInline` is the same flag repostOf/replyCrossPostOf.content_inline carries — when true
 *  *and* the embedded snapshot has a media URL with no genuine MSC4501 body override, its raw
 *  body/formatted_body describe the outer wrapper event's own backwards-compat filler caption (a
 *  bare permalink/filename per MSC4501, per this file's own repost-card rendering logic further
 *  down - see hasPostBodyOverride's callers), not the real embedded post's content. Comparing that
 *  filler against the real fetched event's actual body/formatted_body was always a mismatch,
 *  flagging every such repost/reply as a possible forgery regardless of whether the real content
 *  matched - confirmed live against a genuine, unaltered image repost.
 *
 *  The media URL is *not* content-addressed, despite this function originally assuming it was -
 *  matrix media IDs are opaque and server-assigned at upload time, not derived from the file's own
 *  bytes. Confirmed live: a repost's embedded mxc:// URL and the real post's own mxc:// URL were
 *  different strings pointing at byte-identical images (same SHA-256, same size) - the fediverse
 *  bridge re-uploads media fresh each time it relays an activity that references it, rather than
 *  reusing one upload, so a genuine unaltered repost routinely gets a different media ID than its
 *  original. A raw URL mismatch alone is no longer enough to call something a forgery; if the
 *  dimensions and mimetype in `info` also match, that's about as strong a signal of "same image"
 *  as is available without downloading and hashing the media itself on every verification. */
function formattedBodiesMatch(
    a: { body?: string; formatted_body?: string } | undefined,
    b: { body?: string; formatted_body?: string } | undefined,
): boolean {
    const aFb = realMarkup(a);
    const bFb = realMarkup(b);
    const aLinks = aFb ? readLinks(aFb) : undefined;
    const bLinks = bFb ? readLinks(bFb) : undefined;
    if (aLinks && bLinks) {
        // Both sides have real HTML - identical markup always matches. Otherwise they must link to
        // exactly the same places, in the same order, so a forged repost can't smuggle in a
        // different link or mention behind identical-looking visible text, and say the same thing
        // once each user mention reads as the user it links to. The same mention is written
        // differently on each side when a bridge relays a post: a native post's pill carries the
        // user's display name and its plain body their Matrix ID, while the bridge's snapshot has
        // their fediverse handle in both - confirmed live, a genuine repost of a post mentioning
        // "@fedi_alice_social.example:example.org" read "@alice@social.example" in the
        // snapshot and was flagged as a possible forgery. The bridge also wraps it in <p>.
        if (aFb === bFb) return true;
        return (
            aLinks.hrefs.join("\n") === bLinks.hrefs.join("\n") &&
            collapseWhitespace(htmlVisibleText(aLinks.html)) === collapseWhitespace(htmlVisibleText(bLinks.html))
        );
    }
    // At most one side has any HTML at all - the side without one has no richer representation
    // to compare structurally against, so the only meaningful comparison left is visible text:
    // reduce whichever side does have formatted_body to its own rendered text (sanitizeHtmlText, the
    // same sanitize-html-based stripper HtmlUtils already uses elsewhere - not a hand-rolled
    // regex, given this codebase's own prior ReDoS history in this exact area) and compare that
    // against the other side's plain body. This is exactly what legitimately differs between a
    // native Haven post (never sets formatted_body for plain, unformatted text) and a Fediverse
    // bridge's repost snapshot (always wraps its social.formatted_body in <p>, even when the
    // original had zero formatting) - confirmed live: a real repost of a plain-text Haven post
    // was flagged as a possible forgery purely because of this, despite identical visible text.
    // User mentions read as the user they link to, as above.
    //
    // Line breaks are not part of that visible text: the native post separates its paragraphs with
    // a blank line in plain body, the bridge's snapshot has them as <p> elements, and its own plain
    // social.body joins the same paragraphs with a single line break. So every run of whitespace
    // counts as one space on both sides (see collapseWhitespace), with a break put where each HTML
    // block ends so two paragraphs don't run together into one word.
    //
    // A side with no HTML is plain text through and through, so it also matches when it's the other
    // side's own plain body word for word: nothing can hide behind plain text, and the real event's
    // body is as much its own as its formatted_body. A bridge snapshot built from the original's
    // plain body can lose the original's line breaks without losing anything else - confirmed live:
    // a snapshot reading "shitNow" against an original with "shit<br><br>Now" in formatted_body and
    // "shitNow" in body was flagged as a possible forgery.
    const aText = collapseWhitespace(aLinks ? htmlVisibleText(aLinks.html) : (a?.body ?? ""));
    const bText = collapseWhitespace(bLinks ? htmlVisibleText(bLinks.html) : (b?.body ?? ""));
    if (aText === bText) return true;
    const aBody = collapseWhitespace(bodyWithMentionIds(a));
    const bBody = collapseWhitespace(bodyWithMentionIds(b));
    return (!aFb && aText === bBody) || (!bFb && bText === aBody);
}

/** The links in `html`, in order, and `html` with each user mention's text replaced by the user
 *  ID it links to - see formattedBodiesMatch. Parsed into an inert <template>, so nothing in the
 *  HTML loads or runs. */
function readLinks(html: string): { html: string; hrefs: string[]; mentions: Map<string, string> } {
    const template = document.createElement("template");
    template.innerHTML = html;
    const hrefs: string[] = [];
    const mentions = new Map<string, string>();
    for (const link of template.content.querySelectorAll("a")) {
        const href = link.getAttribute("href") ?? "";
        hrefs.push(href);
        const userId = parsePermalink(href)?.userId;
        if (!userId) continue;
        const text = link.textContent?.trim();
        if (text) mentions.set(text, userId);
        link.textContent = userId;
    }
    return { html: template.innerHTML, hrefs, mentions };
}

/** A content's plain body with each user mention written the way its own formatted_body shows it
 *  (a display name, a fediverse handle) replaced by the user ID that mention links to, so the same
 *  mention reads the same on both sides of a repost. Only whole words are replaced. */
function bodyWithMentionIds(c: { body?: string; formatted_body?: string } | undefined): string {
    let body = c?.body ?? "";
    const fb = realMarkup(c);
    if (!fb) return body;
    for (const [text, userId] of readLinks(fb).mentions) {
        if (text !== userId) body = replaceWholeWord(body, text, userId);
    }
    return body;
}

/** `text` with every occurrence of `word` that stands on its own (whitespace or the start before
 *  it, whitespace, punctuation or the end after it) replaced by `replacement`. */
function replaceWholeWord(text: string, word: string, replacement: string): string {
    if (!word) return text;
    let out = "";
    let from = 0;
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, from)) {
        const end = at + word.length;
        const startsAlone = at === 0 || /\s/.test(text[at - 1]);
        const endsAlone = end === text.length || /[\s.,!?:;)]/.test(text[end]);
        out += text.slice(from, at) + (startsAlone && endsAlone ? replacement : word);
        from = end;
    }
    return out + text.slice(from);
}

/** A content's formatted_body, unless it's really plain text: no tags at all, and the same text as
 *  its own body. Some bridges fill an MSC4501 social.formatted_body with nothing but the plain body,
 *  which carries no structure for formattedBodiesMatch's exact HTML comparison to check. */
function realMarkup(c: { body?: string; formatted_body?: string } | undefined): string | undefined {
    const fb = c?.formatted_body;
    if (!fb) return undefined;
    const tagless = !/<[a-z!/]/i.test(fb);
    if (tagless && collapseWhitespace(htmlVisibleText(fb)) === collapseWhitespace(c?.body ?? "")) return undefined;
    return fb;
}

/** Every run of whitespace as a single space. How a post's paragraphs are separated differs between
 *  a native post and a bridge's snapshot of it (see formattedBodiesMatch) without the post saying
 *  anything different, so spacing alone is never what makes a repost a mismatch. */
function collapseWhitespace(text: string): string {
    return text.replace(/\s+/g, " ").trim();
}

/** The text of an HTML body with a line break where each block or <br> ends - sanitizeHtmlText
 *  alone drops the tags and leaves "one</p><p>two" as "onetwo". */
function htmlVisibleText(html: string): string {
    return sanitizeHtmlText(html.replace(/<\/(?:p|div|li|blockquote|pre|h[1-6])>|<br\s*\/?>/gi, "$&\n"));
}

/** The web address of the post `content` quotes, from its MSC4501 relation's embedded copy of
 *  that post - see stripQuoteFallback. */
function quotedPostUrl(content: Record<string, any> | undefined): string | undefined {
    const url = content?.[MSC4501_RELATES_TO_KEY]?.content?.external_url;
    return typeof url === "string" && url ? url : undefined;
}

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** `content` without a trailing "RT: <link>" line (or QT:/RE:) that links to `quotedUrl`. Fediverse
 *  servers end a quote post's text with that line so software without quote posts still shows a
 *  link to the quoted post. A bridge that turns the quote into an MSC4501 relation leaves the line
 *  out of the post's own text, but a repost's snapshot can still have it - confirmed live, a
 *  genuine repost of a Pleroma quote post was flagged as a possible forgery over just that line.
 *  Only a line linking the very post the original quotes is removed, so nothing else can hide
 *  there. */
function stripQuoteFallback<T extends { body?: string; formatted_body?: string } | undefined>(
    content: T,
    quotedUrl: string,
): T {
    if (!content) return content;
    const url = escapeRegExp(quotedUrl);
    const htmlUrl = escapeRegExp(quotedUrl.replace(/&/g, "&amp;"));
    const stripped = { ...content };
    if (typeof stripped.body === "string") {
        stripped.body = stripped.body.replace(new RegExp(`(^|\\s)(?:RT|QT|RE):\\s*${url}\\s*$`), "");
    }
    if (typeof stripped.formatted_body === "string") {
        const link = `(?:<a\\s[^>]*href="(?:${url}|${htmlUrl})"[^>]*>[^<]*</a>|${url}|${htmlUrl})`;
        const line = `(?:<span>)?(?:<p>)?(?:\\s*<br\\s*/?>)*\\s*(?:RT|QT|RE):\\s*${link}\\s*(?:</p>)?(?:</span>)?\\s*$`;
        // Only the end of the text can hold the line, and matching the whole of a long post could
        // backtrack for a long time over runs of whitespace.
        const fb = stripped.formatted_body;
        const tailStart = Math.max(0, fb.length - (2 * htmlUrl.length + 300));
        stripped.formatted_body = fb.slice(0, tailStart) + fb.slice(tailStart).replace(new RegExp(line, "i"), "");
    }
    return stripped;
}

/** True when `snapshot` is a shortened copy of `real`: plain text ending in "…", and the start of
 *  the real post word for word. A bridge's repost card can carry a preview of the post cut off at a
 *  fixed length instead of the whole text - confirmed live, a genuine repost whose snapshot ended
 *  mid-link in "https://i.poastc…" was flagged as a possible forgery. Everything the card shows is
 *  still checked against the original; only the part after the cut isn't shown. */
function snapshotIsShortenedCopy(
    snapshot: { body?: string; formatted_body?: string } | undefined,
    real: { body?: string; formatted_body?: string } | undefined,
): boolean {
    const body = snapshot?.body ?? "";
    if (!body.endsWith("…") || /<[a-z!/]/i.test(snapshot?.formatted_body ?? "")) return false;
    const start = collapseWhitespace(bodyWithMentionIds({ body: body.slice(0, -1) }));
    if (!start) return false;
    const realFb = realMarkup(real);
    const realTexts = [collapseWhitespace(bodyWithMentionIds(real))];
    if (realFb) realTexts.push(collapseWhitespace(htmlVisibleText(readLinks(realFb).html)));
    return realTexts.some((text) => text.length > start.length && text.startsWith(start));
}

/** Exported for tests only. */
export function repostContentMatches(
    embeddedSource: Record<string, any> | undefined,
    realContent: Record<string, any> | undefined,
    contentInline?: boolean,
): boolean {
    const a = stripOtherAttachmentsTrailer(stripHavenHeader(resolvePostBody(embeddedSource))) as {
        body?: string;
        formatted_body?: string;
        msgtype?: string;
        url?: string;
        file?: { url?: string };
        info?: { mimetype?: string; w?: number; h?: number };
    };
    const b = stripOtherAttachmentsTrailer(stripHavenHeader(resolvePostBody(realContent))) as typeof a;
    const aUrl = a?.url ?? a?.file?.url ?? "";
    const bUrl = b?.url ?? b?.file?.url ?? "";
    const sameDimensionsAndType = !!(
        a?.info?.mimetype &&
        a.info.mimetype === b?.info?.mimetype &&
        a.info.w != null &&
        a.info.w === b?.info?.w &&
        a.info.h != null &&
        a.info.h === b?.info?.h
    );
    const bodyIsWrapperFiller = !!contentInline && !!aUrl && !hasPostBodyOverride(embeddedSource);
    const exactTextMatches = (x: typeof a, y: typeof a): boolean =>
        collapseWhitespace(bodyWithMentionIds(x)) === collapseWhitespace(bodyWithMentionIds(y)) &&
        formattedBodiesMatch(x, y);
    // The snapshot (x) may also end with the quoted post's fallback link or be a shortened copy -
    // see stripQuoteFallback and snapshotIsShortenedCopy.
    const quotedUrl = quotedPostUrl(realContent);
    const textMatches = (x: typeof a, y: typeof a): boolean =>
        exactTextMatches(x, y) ||
        (!!quotedUrl && exactTextMatches(stripQuoteFallback(x, quotedUrl), y)) ||
        snapshotIsShortenedCopy(x, y);
    // See hasRelationPreamble's own doc - only when the snapshot came through an MSC4501 override
    // and the real post has no override of its own (so its header is still in its stock fields).
    const matchesWithoutRealPreamble =
        hasPostBodyOverride(embeddedSource) &&
        !hasPostBodyOverride(realContent) &&
        hasRelationPreamble(b) &&
        textMatches(a, stripLeadingHeaderLine(b));
    return (
        (bodyIsWrapperFiller || textMatches(a, b) || matchesWithoutRealPreamble) &&
        effectiveMediaKind(a) === effectiveMediaKind(b) &&
        hasSameGalleryFiles(a, b) &&
        (aUrl === bUrl || (!!aUrl && !!bUrl && sameDimensionsAndType))
    );
}

/** Whether a repost's snapshot matches the post it reposts, as it is now or as it was first sent:
 *  a snapshot taken before the post was edited (or by a bridge that copies the post as first sent)
 *  is still a genuine copy of it. Confirmed live: a Nostr bridge's repost of an edited post had the
 *  text from before the edit, and was flagged as a possible forgery. */
export function repostMatchesEvent(
    embeddedSource: Record<string, any> | undefined,
    realEvent: MatrixEvent,
    contentInline?: boolean,
): boolean {
    return (
        repostContentMatches(embeddedSource, realEvent.getContent(), contentInline) ||
        (!!realEvent.replacingEvent() &&
            repostContentMatches(embeddedSource, realEvent.getOriginalContent(), contentInline))
    );
}

interface RepostVerificationBadgeProps {
    client: MatrixClient;
    roomId: string;
    eventId: string;
    /** The repost/reply relation's own embedded content snapshot, pre-normalization - what the
     *  card is actually showing, and what gets compared against the real fetched event. */
    embeddedSource: Record<string, any> | undefined;
    /** repostOf/replyCrossPostOf.content_inline - see repostContentMatches's own doc for why this
     *  changes what counts as a meaningful mismatch. */
    contentInline?: boolean;
    /** Verify immediately on mount rather than waiting for a click - see this section's own doc
     *  above for why this is only safe to set for a single focused post, not a whole feed. */
    autoVerify?: boolean;
    /** Filled in with this badge's state and verify, for the tile's boost to use. */
    controlRef?: React.MutableRefObject<RepostVerificationControl | null>;
}

function RepostVerificationBadge({
    client,
    roomId,
    eventId,
    embeddedSource,
    contentInline,
    autoVerify,
    controlRef,
}: RepostVerificationBadgeProps): JSX.Element {
    // Cheap, network-free initial check: if we're already in the room and already have this exact
    // event in the local timeline (the common case for a repost of something in a room you're
    // already in), we can determine verified/forged immediately with no click needed at all.
    const [state, setState] = useState<RepostVerificationState>(() => {
        const room = client.getRoom(roomId);
        const realEvent = room?.findEventById(eventId);
        if (!realEvent) return "unverified";
        return repostMatchesEvent(embeddedSource, realEvent, contentInline) ? "verified" : "forged";
    });
    const stateRef = useRef(state);
    stateRef.current = state;
    // A verify already running, so a boost waiting on it doesn't start a second one.
    const inFlight = useRef<Promise<RepostVerificationResult> | null>(null);

    const runVerify = useCallback(async (): Promise<RepostVerificationResult> => {
        setState("verifying");
        // client.peekInRoom() starts an indefinite background /events long-poll (sync.js's
        // peekPoll, which reschedules itself forever - success or failure - until something calls
        // client.stopPeeking()). Element's own RoomView pairs every peekInRoom with a stopPeeking
        // on cleanup; this didn't, so every verify() against a room we're not a member of leaked
        // one of these polls permanently. They don't multiply (peekInRoom tears down the previous
        // one first), but on an account that verifies against many different source rooms over a
        // long session, the constant teardown/recreate churn (each one abandoning an in-flight
        // request/retry timer) was the actual cause of the freeze/crash reported on @q's real
        // account - never reproduced on the much lighter-use q_test account. Must stop peeking once
        // we're done with it, and only if we're the one who started it here.
        let weArePeeking = false;
        try {
            let room = client.getRoom(roomId);
            if (!room) {
                await client.peekInRoom(roomId);
                weArePeeking = true;
                room = client.getRoom(roomId);
            }
            if (!room) throw new Error("room not accessible after peek");
            let realEvent = room.findEventById(eventId) ?? null;
            if (!realEvent) {
                if (room.getMyMembership() === KnownMembership.Join) {
                    realEvent = await fetchRoomEventWithRetry(client, roomId, eventId);
                } else {
                    // client.getEventTimeline() (GET /rooms/{id}/context/{id}) reliably 403s for a
                    // peeked-but-unjoined room on at least Synapse, even when world_readable -
                    // confirmed live. client.fetchRoomEvent() (GET /rooms/{id}/event/{id}) was
                    // assumed to fail the same way from an earlier test against a different room,
                    // but resolveAndOpenPost's own peeked-knock-room fallback (same call, same
                    // retry-on-eventual-consistency reasoning as the joined-member branch above)
                    // proved live that it *can* succeed for a peeked non-member too - a reply whose
                    // target this loop alone failed to find within its page budget opened instantly
                    // through that path instead. Try it first for the same reason it's used there:
                    // a single targeted fetch not finding the event in this room's already-backfilled
                    // /messages history yet doesn't mean the homeserver can't still resolve it
                    // directly (e.g. via federation), and retrying briefly costs nothing once a
                    // click already means the user is waiting either way. Only page backwards through
                    // /messages (what client.scrollback() calls) as a second attempt if that outright
                    // fails - confirmed to actually honor world_readable for a genuine non-member
                    // peeker even when the targeted fetch doesn't, the same way "load more history"
                    // already does for any peeked room's timeline. A room whose world_readable grant
                    // is newer than this specific event will still correctly come up empty either
                    // way - that reflects real, non-retroactive Matrix history_visibility semantics
                    // (an event's visibility is fixed by whichever value was in effect when it was
                    // sent, not whatever the room's value happens to be now), not a bug to route
                    // around.
                    try {
                        realEvent = await fetchRoomEventWithRetry(client, roomId, eventId);
                    } catch {
                        for (let page = 0; page < 15 && !realEvent; page++) {
                            const before = room.getLiveTimeline().getEvents().length;
                            await client.scrollback(room, 100);
                            realEvent = room.findEventById(eventId) ?? null;
                            if (room.getLiveTimeline().getEvents().length === before) break;
                        }
                    }
                }
            }
            if (!realEvent) throw new Error("event not found");
            const result = repostMatchesEvent(embeddedSource, realEvent, contentInline) ? "verified" : "forged";
            setState(result);
            return { state: result, realContent: realEvent.getContent() };
        } catch {
            setState("failed");
            return { state: "failed" };
        } finally {
            if (weArePeeking) client.stopPeeking();
        }
    }, [client, roomId, eventId, embeddedSource, contentInline]);

    const verify = useCallback((): Promise<RepostVerificationResult> => {
        if (!inFlight.current) {
            inFlight.current = runVerify().finally(() => {
                inFlight.current = null;
            });
        }
        return inFlight.current;
    }, [runVerify]);

    useEffect(() => {
        if (!controlRef) return;
        controlRef.current = { state: () => stateRef.current, verify };
        return () => {
            controlRef.current = null;
        };
    }, [controlRef, verify]);

    useEffect(() => {
        if (autoVerify) void verify();
        // Only ever want this once, on mount, for the specific post it was opened onto - not on
        // every re-render, and not re-triggered by verify's own identity changing.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoVerify]);

    if (state === "verified") {
        return (
            <Tooltip label="Post source verified.">
                <div className="social_RepostVerificationBadge social_RepostVerificationBadge--verified">
                    <CheckCircleSolidIcon width="14" height="14" />
                </div>
            </Tooltip>
        );
    }

    const label =
        state === "forged"
            ? "Content does not match the original post. Possible forgery."
            : state === "failed"
              ? "Verification attempt failed. Unable to access event."
              : state === "verifying"
                ? "Verifying…"
                : "Post source is unverified. Click to verify.";

    const Icon = state === "forged" ? BlockIcon : state === "failed" ? ErrorSolidIcon : HelpSolidIcon;

    return (
        <Tooltip label={label}>
            <button
                type="button"
                className={`social_RepostVerificationBadge social_RepostVerificationBadge--${state}`}
                onClick={(e) => {
                    e.stopPropagation();
                    void verify();
                }}
                disabled={state === "verifying"}
            >
                <Icon width="14" height="14" className={state === "verifying" ? "social_RepostVerificationBadge_spin" : undefined} />
            </button>
        </Tooltip>
    );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export const SocialEventTile = React.memo(function SocialEventTile({
    event,
    room,
    isLiked,
    isReposted,
    replyCount,
    hideRoomName,
    onViewThread,
    onRoomClick,
    onViewUser,
    onOpenUserPanel,
    onLike,
    onReply,
    onNavigateToProfile,
    pillsGeneration,
    forceFullTimestamp,
    isHighlighted,
    flat,
    isFocused,
    highlights,
}: Props): JSX.Element | null {
    const client = useMatrixClientContext();

    // All hooks unconditionally before any early returns (Rules of Hooks).
    // Haven: direct replies only, completed from the full thread when this post is a thread root.
    const displayedReplyCount = useDirectReplyCount(client, room, event, replyCount);
    const [likeBusy, setLikeBusy] = useState(false);
    const [boostBusy, setBoostBusy] = useState(false);
    // Haven: a boost sent from a room we're only peeking (not joined) still succeeds - it always
    // lands in our own profile room - but sendRepost skips the 🔁 reaction it would otherwise also
    // put on the original, since we can't react in a room we're not in. isReposted is purely
    // reaction-based, and the repost count only picks the boost up once its record syncs back. This
    // is the local, optimistic stand-in for that one case - set once sendRepost confirms the
    // reaction didn't go out, and never cleared, since the reaction never reaches the server for
    // this to later reconcile against.
    const [optimisticRepostNoReaction, setOptimisticRepostNoReaction] = useState(false);
    const eventId = event.getId();
    // A post with zero reactions has no Relations aggregator in the SDK yet at all (
    // room.relations.getChildEventsForEvent returns undefined until the first one is added) — a
    // plain useMemo keyed on [client, room.roomId, eventId] would capture that `null` forever and
    // never learn a Relations object came into existence later, since none of those deps ever
    // change for a given post. That reproduced as "my reaction doesn't show up until I leave and
    // re-open the feed" (the remount recomputes the memo fresh). Once a Relations object exists it
    // manages its own live Add/Remove/Redaction updates fine (see SocialReactionsRow) — this only
    // needs to keep checking *before* that first object exists.
    const [reactions, setReactions] = useState<Relations | null>(() =>
        eventId ? getPostReactions(client, room.roomId, eventId) : null,
    );
    useEffect(() => {
        if (!eventId || reactions) return;
        const checkForRelations = (): void => {
            const found = getPostReactions(client, room.roomId, eventId);
            if (found) setReactions(found);
        };
        room.on("Room.timeline" as any, checkForRelations);
        // Haven: reactions fetched straight from the server (see utils/postReactions.ts) are
        // aggregated without any Room.timeline event, so listen for that load finishing too.
        const unsubscribeLoaded = onPostReactionsLoaded((loadedRoomId, loadedEventId) => {
            if (loadedRoomId === room.roomId && loadedEventId === eventId) checkForRelations();
        });
        return () => {
            room.off("Room.timeline" as any, checkForRelations);
            unsubscribeLoaded();
        };
    }, [client, room, eventId, reactions]);
    // Like/Repost action-bar buttons always show their own reaction's count directly (see
    // LikeButton's own comment) rather than relying on SocialReactionsRow's separate pills for that
    // number - needs its own live-updating count here since `reactions` is a long-lived, mutating
    // Relations instance (same object reference throughout, not a fresh one per change), so a plain
    // derivation off it wouldn't re-run when a reaction is added/removed. Mirrors
    // SocialReactionsRow's own identical RelationsEvent listener pattern.
    const [reactionGroups, setReactionGroups] = useState(() => getReactionGroups(reactions));
    useEffect(() => {
        setReactionGroups(getReactionGroups(reactions));
        if (!reactions) return;
        const update = (): void => setReactionGroups(getReactionGroups(reactions));
        reactions.on(RelationsEvent.Add, update);
        reactions.on(RelationsEvent.Remove, update);
        reactions.on(RelationsEvent.Redaction, update);
        return () => {
            reactions.off(RelationsEvent.Add, update);
            reactions.off(RelationsEvent.Remove, update);
            reactions.off(RelationsEvent.Redaction, update);
        };
    }, [reactions]);
    const likeReactionCount = reactionGroups.find((g) => g.content === "👍")?.events.length ?? 0;
    // Haven: 🔁 reactions plus MSC4501 repost records of this post, each person once.
    const matrixReposters = useMatrixReposters(
        client,
        eventId,
        reactionGroups.find((g) => g.content === "🔁")?.events ?? [],
    );
    // Haven: counts the post's bridge reports from its source network (see utils/postCounts),
    // combined with the Matrix side's own. Every skin tone of 👍 is a like there.
    const externalCounts = usePostCounts(client, room, event);
    const matrixLikeCount = externalCounts
        ? reactionGroups.reduce((n, g) => (baseEmoji(g.content) === "👍" ? n + g.events.length : n), 0)
        : likeReactionCount;
    // Haven: see optimisticRepostNoReaction's own doc above - folds the optimistic "I boosted, but
    // the reaction never reached the server" state into the same two values the real, reaction-
    // based ones feed, so the button below doesn't need to know which case it's rendering.
    const displayIsReposted = isReposted || optimisticRepostNoReaction;
    if (optimisticRepostNoReaction) matrixReposters.add(client.getSafeUserId());
    // Haven: likes and reposts sent since the counts were can't be in the network's numbers yet.
    const reactionsOf = (emoji: string): MatrixEvent[] =>
        reactionGroups.flatMap((g) => (baseEmoji(g.content) === emoji ? g.events : []));
    const displayRepostReactionCount = combinedCount(
        "reposts",
        matrixReposters.size,
        externalCounts?.reposts,
        externalCounts,
        // Only 🔁 that counts as a repost: not from someone who quoted the post instead.
        countNewerThan(reactionsOf("🔁"), externalCounts, matrixReposters) + (optimisticRepostNoReaction ? 1 : 0),
    );
    const displayLikeCount = combinedCount(
        "likes",
        matrixLikeCount,
        externalCounts?.likes,
        externalCounts,
        countNewerThan(reactionsOf("👍"), externalCounts),
    );
    const displayReplyCount = combinedCount("replies", displayedReplyCount, externalCounts?.replies, externalCounts);
    const quoteCount = externalCounts?.quotes ?? 0;
    const myUserId = client.getSafeUserId();
    const canReact =
        room.getMyMembership() === KnownMembership.Join && room.currentState.maySendEvent(EventType.Reaction, myUserId);
    const canSelfRedact = room.currentState.maySendEvent(EventType.RoomRedaction, myUserId);
    const [menuDisplayed, menuHandle, openMenu, closeMenu] = useContextMenu<HTMLButtonElement>();
    // Haven: a custom emoji right-clicked in the post opens its menu there, with "Add to Pack" for it.
    const [emojiMenu, setEmojiMenu] = useState<{ left: number; top: number; image: AddToPackImage } | null>(null);
    const handleArticleContextMenu = useCallback(
        (e: React.MouseEvent): void => {
            const image = inlineImageFromTarget(e.target, event);
            if (!image) return;
            e.preventDefault();
            e.stopPropagation();
            setEmojiMenu({ left: e.clientX, top: e.clientY, image });
        },
        [event],
    );

    // An edit changes what event.getContent() returns without changing `event` itself, so this
    // re-renders when one lands - including the user's own, sent from the "..." menu's Edit.
    const [, onReplaced] = useReducer((n: number) => n + 1, 0);
    useEffect(() => {
        event.on(MatrixEventEvent.Replaced, onReplaced);
        return () => {
            event.off(MatrixEventEvent.Replaced, onReplaced);
        };
    }, [event]);
    const canEdit = canEditPost(client, event);
    const openEditDialog = useCallback(() => {
        Modal.createDialog(EditPostDialog, { client, event, room }, "social_PostDialog_wrapper");
    }, [client, event, room]);
    const imgRef = useRef<HTMLImageElement>(null);
    // For the embedded repost/reply-cross-post cards' own images below - separate refs since a
    // post can show all three at once (its own file, a repost card, a quoted-reply card).
    const repostImgRef = useRef<HTMLImageElement>(null);
    const quotedImgRef = useRef<HTMLImageElement>(null);

    // MAudioBody/MVoiceMessageBody (stock audio & voice-message players, reused below) read
    // RoomContext.roomViewStore to register with PlaybackQueue — legacy RoomContext's own default
    // has `roomViewStore: undefined!` (a documented stock escape hatch), which is fine for most
    // consumers but would throw here since PlaybackQueue.forRoom actually calls a method on it.
    // Override just that field with the real singleton; everything else (incl.
    // timelineRenderingType: Room, which controls whether the file-info row also shows) already
    // matches the ambient default.
    const ambientRoomContext = useContext(RoomContext);
    const stockMediaRoomContext = useMemo(
        () => ({ ...ambientRoomContext, roomViewStore: SDKContextClass.instance.roomViewStore }),
        [ambientRoomContext],
    );

    const handleRoomClick = useCallback(() => {
        onRoomClick?.(room.roomId);
    }, [onRoomClick, room.roomId]);

    const handleLike = useCallback(async () => {
        if (!onLike || likeBusy) return;
        // Haven: liking sends a 👍 reaction directly onto this event, in this room - genuinely
        // impossible without being a member (unlike a quote-post, there's no own-room fallback for
        // a reaction), so a peeked, not-joined room gets the explanatory modal instead of a doomed
        // network request. See showActionRequiresFollowModal's own doc.
        if (room.getMyMembership() !== KnownMembership.Join) {
            showActionRequiresFollowModal(client, room, event, "like");
            return;
        }
        setLikeBusy(true);
        try {
            await onLike();
        } finally {
            setLikeBusy(false);
        }
    }, [onLike, likeBusy, client, room, event]);

    // Any emoji reaction sent via the React button's picker (not just the 👍 shortcut above, which already
    // gets its own receipt from sendLike) still counts as reading this post.
    const handleReact = useCallback(() => {
        void sendPostReadReceipt(client, room.roomId, event.getId()!);
    }, [client, room, event]);

    const openReplyDialog = useCallback(() => {
        if (!onReply) return;
        // Haven: a reply is a real m.thread-related event sent straight into this room (see
        // sendComment in social-actions.ts) - unlike a quote-post, it has no own-room fallback, so
        // it would fail outright if sent from a room the viewer is only peeking. Gate the composer
        // itself rather than let it open onto a reply that can't actually send.
        if (room.getMyMembership() !== KnownMembership.Join) {
            showActionRequiresFollowModal(client, room, event, "reply to");
            return;
        }
        Modal.createDialog(
            ReplyComposerDialog,
            {
                client,
                replyingToName: postAuthorName(event).name,
                room,
                replyTargetEvent: event,
                onReply,
            },
            "social_ReplyDialog_wrapper",
        );
    }, [onReply, event, room, client]);

    // Boost = a repost with no added commentary, sent straight to the user's own profile room with
    // no composer — see MSC4501's Reposting/Boosting/Retweeting section. Per the MSC, the outer
    // body is a permalink to the boosted event (not empty) so a non-compliant client viewing it as
    // a plain m.room.message shows a normal clickable link rather than a blank bubble.
    const profileRoomId = useProfileRoomLink(client, myUserId);
    // The repost card's verification badge, when this post is a repost (see RepostVerificationBadge).
    const repostCardVerification = useRef<RepostVerificationControl | null>(null);

    /**
     * For a plain repost, whether reposting or quoting it acts on the post it reposted instead, per the
     * Social.repostOriginalOfRepost setting: that post (its real content, or the repost's copy of
     * it when the real one isn't at hand), null to repost the repost itself, undefined when the
     * user cancelled. "When verified" verifies the repost card in place first: a copy that can't be
     * checked quietly reposts the repost, and one that doesn't match asks.
     */
    const resolveRepostTarget = useCallback(async (action: "repost" | "quote"): Promise<RepostContent | null | undefined> => {
        const original = repostedOriginal(event.getContent());
        if (!original) return null;
        const mode = SettingsStore.getValue("Social.repostOriginalOfRepost");
        if (mode === "never") return null;
        const { via: _via, content: copy, ...post } = original;
        const localReal = client.getRoom(original.room_id)?.findEventById(original.event_id)?.getContent();
        if (mode === "always") return { ...post, content: localReal ?? copy };

        const control = repostCardVerification.current;
        if (!control) return null;
        const known = control.state();
        const result: RepostVerificationResult =
            (known === "verified" || known === "forged") && localReal
                ? { state: known, realContent: localReal }
                : await control.verify();
        const real = result.realContent ?? copy;
        if (result.state === "verified") return { ...post, content: real };
        if (result.state !== "forged") return null;
        const { finished } = Modal.createDialog(RepostForgeryDialog, {
            authorName: original.displayname || original.sender,
            action,
        });
        const [choice] = (await finished) as [RepostForgeryChoice?];
        if (choice === "original") return { ...post, content: real };
        if (choice === "repost") return null;
        return undefined;
    }, [client, event]);

    // Quote post. On a plain repost, the Social.repostOriginalOfRepost setting picks whether this
    // quotes the repost or the post it reposted, as for the Repost button (see resolveRepostTarget).
    const openRepostDialog = useCallback(async () => {
        const original = await resolveRepostTarget("quote");
        if (original === undefined) return;
        let reposted: RepostContent;
        let permalink: string;
        let previewEvent: MatrixEvent;
        if (original) {
            reposted = original;
            permalink = postPermalink({ ...original, via: repostedOriginal(event.getContent())?.via });
            previewEvent =
                client.getRoom(original.room_id)?.findEventById(original.event_id) ??
                new MatrixEvent({
                    type: "m.room.message",
                    sender: original.sender,
                    content: original.content,
                    event_id: original.event_id,
                    room_id: original.room_id,
                });
        } else {
            const displayname = postAuthorDisplayName(event);
            reposted = {
                event_id: event.getId() ?? "",
                room_id: room.roomId,
                sender: event.getSender() ?? "",
                ...(displayname ? { displayname } : {}),
                content: event.getContent(),
            };
            const permalinks = new RoomPermalinkCreator(room);
            permalinks.load();
            permalink = permalinks.forEvent(reposted.event_id);
            previewEvent = event;
        }
        Modal.createDialog(RepostDialog, { client, reposted, permalink, previewEvent }, "social_RepostDialog_wrapper");
    }, [event, room, client, resolveRepostTarget]);

    const handleBoost = useCallback(async () => {
        // profileRoomId is a real GET /profile network round trip (see useProfileRoomLink) and can
        // still be resolving here. Unlike a composer, a boost sends immediately with no room picker
        // to double check against, so there's no safe local fallback to guess with - ask the user
        // to wait instead of risking a silent boost into the wrong room.
        if (profileRoomId === undefined) {
            Modal.createDialog(QuestionDialog, {
                title: "Still loading your profile",
                description: "Your profile is still loading. Try boosting again in a moment.",
                hasCancelButton: false,
                button: "OK",
            });
            return;
        }
        const targetRoomId = profileRoomId;

        if (!targetRoomId) {
            const { finished } = Modal.createDialog(QuestionDialog, {
                title: "No profile room set",
                description: "You don't have a profile room yet, so there's nowhere for a boost to go.",
                button: "Go to Profile",
            });
            finished.then(([goToProfile]: [boolean?]) => {
                if (goToProfile) onNavigateToProfile?.();
            });
            return;
        }

        setBoostBusy(true);
        try {
            const original = await resolveRepostTarget("repost");
            if (original === undefined) return;
            if (original) {
                const via = repostedOriginal(event.getContent())?.via;
                await sendRepost(client, targetRoomId, postPermalink({ ...original, via }), original);
                return;
            }
            const boostedEventId = event.getId() ?? "";
            const displayname = postAuthorDisplayName(event);
            const reposted: RepostContent = {
                event_id: boostedEventId,
                room_id: room.roomId,
                sender: event.getSender() ?? "",
                ...(displayname ? { displayname } : {}),
                content: event.getContent(),
            };
            // .load() is required for the creator to actually populate its own server-via
            // candidates from room state - without it, forEvent() silently emits a via-less
            // permalink (found 2026-08-16: this call never had it, so no boost's matrix.to link
            // ever carried ?via= hints despite the class fully supporting it).
            const boostPermalinkCreator = new RoomPermalinkCreator(room);
            boostPermalinkCreator.load();
            const permalink = boostPermalinkCreator.forEvent(boostedEventId);
            const { reactionSent } = await sendRepost(client, targetRoomId, permalink, reposted);
            if (!reactionSent) setOptimisticRepostNoReaction(true);
        } finally {
            setBoostBusy(false);
        }
    }, [client, myUserId, profileRoomId, event, room, onNavigateToProfile, resolveRepostTarget]);

    // Derived values and early returns after all hooks.
    const sender = event.sender;
    const content = event.getContent<{
        body?: string;
        msgtype?: string;
        format?: string;
        formatted_body?: string;
        [MSC4501_BODY_KEY]?: string;
        [MSC4501_FORMATTED_BODY_KEY]?: string;
        url?: string;
        filename?: string;
        info?: MediaEventInfo;
        // The standard Matrix shape for an E2EE attachment - never has its own name/mimetype (those
        // live on `info`/`filename` instead, same as an unencrypted content.url) - see the file
        // attachment rendering section below for why this needs decrypting before it's usable at all.
        file?: EncryptedFile;
        "software.haven.remove_header"?: boolean;
        [MSC4501_RELATES_TO_KEY]?: {
            rel_type?: string;
            event_id: string;
            room_id: string;
            sender: string;
            displayname?: string;
            // The entire original event's content, copied in as-is per MSC4501 — arbitrary keys
            // (formatted_body, format, media fields, anything else), not a fixed known shape.
            // Absent (undefined) when content_inline is true — see repostOf/replyTo derivation
            // below for the fallback to the outer event's own content in that case.
            content?: Record<string, unknown>;
            content_inline?: boolean;
            // Per MSC4501, the server(s) a resolver should try when room_id isn't already known
            // locally - see resolveAndOpenPost's own doc for why this needs to reach getRoomSummary/
            // joinRoom/knockRoom, not just get parsed here and dropped.
            via?: string[];
        };
        "m.relates_to"?: {
            rel_type?: string;
            event_id?: string;
            "m.in_reply_to"?: { event_id: string };
        };
    }>();
    // content_inline: true means this event's own content doubles as the embedded snapshot of a
    // reposted/replied-to post too (see repostOfContent/replyCrossPostOfContent and displayContent
    // further down) - checked directly off the wire rather than via repostOf/replyCrossPostOf,
    // which aren't computed until further down and don't need duplicating just for this one check.
    // Used below to suppress the *outer* body/caption area entirely when content_inline (all of
    // that content already renders inside the repost/reply card instead - see suppressBoostBody) -
    // NOT to skip the org.matrix.msc4501.social.body/formatted_body override itself, which always
    // takes priority over stock body/formatted_body regardless of content_inline.
    const isContentInlineRelation = !!content[MSC4501_RELATES_TO_KEY]?.content_inline;
    // org.matrix.msc4501.social.body always takes priority over stock body when filled out (see
    // postBody.ts), used everywhere below EXCEPT the boost-permalink detection a few lines down,
    // which specifically wants the raw stock body (MSC4501's compat-fallback permalink lives there
    // regardless of whether a rich social.body caption also exists - see rawBody's own comment).
    const body = resolvePostBodyString(content);
    const rawBody = content.body ?? "";

    // m.in_reply_to — detect and strip the Matrix fallback quote from the body. Read off the wire
    // content, not the (possibly edit-substituted) `content` above - an edit's m.new_content never
    // re-declares the original m.relates_to, so reading it from `content` would silently drop the
    // "in reply to" indicator the moment this message gets edited.
    const inReplyToId =
        (event.getWireContent()?.["m.relates_to"] as { "m.in_reply_to"?: { event_id: string } } | undefined)?.[
            "m.in_reply_to"
        ]?.event_id ?? null;
    let displayBody = body;
    let replyFallbackSender: string | null = null;
    if (inReplyToId && body.startsWith("> ")) {
        replyFallbackSender = body.match(/^> <([^>]+)>/)?.[1] ?? null;
        displayBody = stripReplyFallback(body);
    }

    const relatesTo = content[MSC4501_RELATES_TO_KEY];
    const repostOf = relatesTo?.rel_type === MSC4501_REL_TYPE_REPOST ? relatesTo : undefined;
    const replyCrossPostOf = relatesTo?.rel_type === MSC4501_REL_TYPE_REPLY ? relatesTo : undefined;
    // content_inline: true means the outer event's own content *is* the embedded copy (no separate
    // relates_to.content sent) — used by e.g. a bridge that already builds one copy of the
    // reposted/replied-to content as this event's own content, rather than duplicating it into
    // relates_to.content too. Falls back to relates_to.content otherwise (the normal case).
    // resolvePostBody first, stripHavenHeader second - the header-strip works generically off
    // whatever's in .body/.formatted_body, so it needs to see the already-resolved (social.body/
    // social.formatted_body-preferred) fields, not the stock ones it'd otherwise strip instead.
    // The un-stripped/un-resolved source is kept around too (repostOfSourceContent/
    // replyCrossPostOfSourceContent) so hasPostBodyOverride can check it further down, to tell a
    // genuine MSC caption apart from content_inline's usual backwards-compat filler.
    //
    // content_inline reuses this whole event's own `content` as the embedded snapshot - but that
    // object also carries a field that describes *this* wrapper event itself, not the post being
    // reposted/replied to: its own relates_to (the repost/reply relation). Left in, it makes the
    // embedded snapshot look like it's itself a repost/reply of whatever it points at - most
    // visibly when this snapshot ends up standing in for the real target post (repostedMockEvent
    // below, used as resolveAndOpenPost's fallback while a knock-restricted room hasn't finished
    // syncing yet): the fallback gets rendered as a full post via SocialEventTile, which then
    // misreads the leftover relates_to as a genuine self-repost that never happened. Stripped here,
    // once, rather than at every downstream consumer.
    //
    // MSC4503 external_handle used to need the same treatment (a reposter/replier's own linked
    // Fediverse identity leaking onto the embedded original's ExternalHandleIcon) - no longer
    // relevant now that the icon is sourced from a live profile lookup keyed off the correct
    // sender (repostOf.sender/replyCrossPostOf.sender) rather than off this content object at all,
    // see repostedSenderProfile/replyCrossPostSenderProfile below.
    const repostOfSourceContent = repostOf?.content_inline ? withoutWrapperOnlyFields(content) : repostOf?.content;
    const repostOfContent = stripHavenHeader(resolvePostBody(repostOfSourceContent));
    const replyCrossPostOfSourceContent = replyCrossPostOf?.content_inline
        ? withoutWrapperOnlyFields(content)
        : replyCrossPostOf?.content;
    const replyCrossPostOfContent = stripHavenHeader(resolvePostBody(replyCrossPostOfSourceContent));
    // Haven: a repost of a repost. The embedded snapshot (repostOfSourceContent) is itself a post
    // that reposted something else - its own relates_to survives inside the snapshot when this
    // tile's relation is a normal (non-content_inline) one, since only content_inline strips the
    // wrapper's own relation (withoutWrapperOnlyFields above). Rendered flat, the snapshot's own
    // text/media - which, for a boost, is really the *original* author's - ends up under the
    // middle reposter's name, as though they'd said it. So it's split out instead: the card shows
    // the middle reposter, and the original post renders in a second, nested card under its own
    // "reposted X's post" line. Only ever one level deep - whatever the nested post itself might
    // be reposting is deliberately never looked at (nestedRepostRelation is only read off
    // repostOfSourceContent, never off nestedRepostSourceContent).
    const nestedRepost = repostOf ? resolveNestedRepost(repostOfSourceContent) : undefined;
    const nestedRepostRelation = nestedRepost?.relation;
    const nestedRepostSourceContent = nestedRepost?.sourceContent;
    // Only worth splitting out when there's actually a snapshot of the nested post to show - a
    // nested relation with no content at all falls back to the plain single-card rendering
    // (resolveNestedRepost returns undefined for that).
    const isNestedRepost = !!nestedRepost;
    const nestedRepostContent = isNestedRepost
        ? stripHavenHeader(resolvePostBody(nestedRepostSourceContent))
        : undefined;
    // The middle reposter's own snapshot only has anything of its own to show when it wasn't
    // content_inline - then its own caption/media sit alongside (not inside) the nested post's.
    // When content_inline, the whole snapshot *is* the nested post's content, all of which renders
    // in the nested card instead.
    // The outer event's own content can carry the same redundant header (e.g. a cross-posted
    // reply's own body opening with "⤵️ Reply to X's post:") when it's rendered directly as this
    // tile's main body below — Haven's own RepliedToProfileIndicator/PostRelationHeaderLine already
    // show the equivalent line, so strip it the same way as the embedded copies above. The
    // org.matrix.msc4501.social.body/formatted_body override always applies here too (same as
    // repostOfContent/replyCrossPostOfContent above) - when content_inline is true this ends up
    // resolving the exact same content those two do, which is fine: displayContent is never
    // actually *shown* in that case (suppressBoostBody unconditionally hides the outer body then,
    // since everything real already renders inside the repost/reply card instead).
    const displayContent = relatesTo ? stripHavenHeader(resolvePostBody(content)) : resolvePostBody(content);
    // A boost/retweet per MSC4501: the outer body is *only* a permalink to the reposted event
    // (rather than empty) so a non-compliant client still shows a normal clickable link instead of
    // a blank bubble. Detected by content_inline, or by parsing the body as a permalink and
    // checking it points at the same event relates_to references — anything else (real commentary,
    // or a link elsewhere) is a quote-post, even if that commentary happens to look like a URI.
    // Deliberately the raw stock body (rawBody), not the resolved one - MSC4501's compat-fallback
    // permalink is meant to live in stock body regardless of whether a rich social.body caption
    // also exists (see rawBody's own comment above).
    const repostPermalink = repostOf && !repostOf.content_inline ? parsePermalink(rawBody.trim()) : null;
    // Haven: both override fields present and empty also make it a plain repost, whatever the stock
    // body says - the sender is saying this repost has no text of its own (matches Haven Android).
    const isBoost = !!(
        repostOf &&
        (repostOf.content_inline ||
            hasEmptyPostBodyOverrides(content) ||
            (repostPermalink &&
                repostPermalink.eventId === repostOf.event_id &&
                repostPermalink.roomIdOrAlias === repostOf.room_id))
    );
    // A boost's own body is normally just the permalink above, so there's nothing worth rendering
    // as the main post body (BoostedIndicator's "reposted X's post" line covers it). But some
    // bridges also attach a real caption via formatted_body (e.g. an ActivityPub "boosted" note),
    // or via the MSC4501 social.body/social.formatted_body override fields (now also a plain-text
    // caption, not just HTML - stock body alone doesn't count, since for a non-inline boost that's
    // just the permalink per MSC4501, not real commentary) - show that instead of discarding it,
    // unless the bridge sets software.haven.remove_header to say its caption just duplicates
    // Haven's own header line. The MSC4501 override fields always count here, even when
    // content_inline (org.matrix.msc4501.social.body/formatted_body always trumps stock body/
    // formatted_body, no exceptions besides the raw-permalink check above) - whether this actually
    // ends up shown to the user is a separate question, handled by suppressBoostBody below, which
    // unconditionally hides the whole outer body area for a content_inline relation regardless of
    // what boostHasCaption computes here.
    //
    // Haven: once either override field is present at all - even as an empty string - it replaces
    // the stock fields entirely (see postBody.ts), so the stock formatted_body is no longer this
    // post's caption. An empty override is how a sender keeps a plain boost caption-free in Social
    // while still giving ordinary room timelines a "🔁 X reposted Y's post" formatted_body; counting
    // that stock formatted_body here rendered it as a caption anyway.
    const boostHasCaption =
        isBoost &&
        (hasPostBodyOverrideField(content)
            ? (typeof content[MSC4501_FORMATTED_BODY_KEY] === "string" &&
                  (content[MSC4501_FORMATTED_BODY_KEY] as string).trim() !== "") ||
              (typeof content[MSC4501_BODY_KEY] === "string" && (content[MSC4501_BODY_KEY] as string).trim() !== "")
            : content.format === "org.matrix.custom.html" &&
              typeof content.formatted_body === "string" &&
              content.formatted_body.trim() !== "");
    // remove_header is backwards-compat only (see stripHavenHeader's own comment) - never
    // considered once the event carries either MSC4501 body override, regardless of caption state.
    // isContentInlineRelation is checked unconditionally (repost or cross-posted reply alike) -
    // content_inline means this same content object doubles as the embedded snapshot rendered in
    // the repost/reply card further down (see repostOfContent/replyCrossPostOfContent above), so
    // whatever it resolves to here belongs inside that card only, never duplicated into the outer
    // wrapper's own body area too.
    const suppressBoostBody =
        isContentInlineRelation ||
        (isBoost && (!boostHasCaption || (!hasPostBodyOverrideField(content) && !!content["software.haven.remove_header"])));

    // Live-resolve the reposted-from sender's current avatar/displayname instead of (or in
    // addition to) trusting repost_of's own embedded snapshot — see project memory for why avatar
    // has no embedded fallback at all, while displayname prefers live but still falls back.
    const repostedSenderProfile = useLiveUserProfile(client, repostOf?.sender);
    // Same live lookup for a cross-posted reply's own original author - used below for its own
    // ExternalHandleIcon, same reasoning as repostedSenderProfile's.
    const replyCrossPostSenderProfile = useLiveUserProfile(client, replyCrossPostOf?.sender);

    // Fallback for the post's own sender. Two distinct gaps this covers, not just one:
    // (1) room membership (event.sender) can be null even once membersLoaded() is confirmed true —
    //     e.g. a bridged/federated account that has since left the room it posted in, which no
    //     amount of loadMembersIfNeeded()/retrying can fix, since there's nothing left to load.
    // (2) sender can be a real, resolved RoomMember that's still missing a usable avatar/displayname
    //     — e.g. a bridge puppet whose own m.room.member content was never given an avatar_url/
    //     displayname (or was set before the bridge populated the account's real profile), even
    //     though the account's global profile has both. RoomMember.name/rawDisplayName silently
    //     fall back to the raw MXID in this case, so sender existing isn't proof it has a real name.
    // A live profile lookup is room-independent, so it covers both — fetched unconditionally (not
    // just when sender is null) and used to fill in whichever of avatar/name sender's own room
    // membership didn't actually provide.
    const liveSenderProfile = useLiveUserProfile(client, event.getSender() ?? undefined);
    // Shown in place of the MXID when the bridge vouched for it (see profileConnections.ts).
    const senderVerifiedHandle = useVerifiedHandle(client, event.getSender() ?? undefined, liveSenderProfile);
    const senderAvatarMxc = sender?.getMxcAvatarUrl() || liveSenderProfile?.avatarUrl;
    const senderHasRealName = !!sender && sender.rawDisplayName !== sender.userId;
    // Haven: MSC4144 per-message profile - takes priority over everything else below when
    // present, but the MXID shown under the name (handleSenderClick's target, senderMxid button
    // further down) is never touched by this - it's cosmetic display only, not a real identity
    // swap.
    const perMessageProfile = getPerMessageProfile(event);
    const perMessageAvatarUrl = resolvePerMessageAvatarUrl(perMessageProfile);
    const senderDisplayName =
        perMessageProfile?.displayname ||
        (senderHasRealName ? sender!.rawDisplayName : null) ||
        liveSenderProfile?.displayName ||
        event.getSender() ||
        undefined;
    // Haven: MSC4589 formatted display name, from wherever senderDisplayName came from. The global
    // profile's only counts for a member still in the room, as with the member event's own.
    const senderDisplayNameHtml = perMessageProfile?.displayname
        ? getFormattedDisplayNameHtml(perMessageProfile as unknown as Record<string, unknown>, senderDisplayName)
        : senderHasRealName
          ? getMemberFormattedDisplayNameHtml(sender, liveSenderProfile)
          : sender?.membership === KnownMembership.Join
            ? renderFormattedDisplayName(liveSenderProfile?.formattedDisplayName, senderDisplayName)
            : undefined;

    // Renders content.formatted_body (sanitized HTML incl. user/room pills) the same way
    // Element's own message tiles do, falling back to the plain body when unformatted.
    const eventContentBodyVm = useCreateAutoDisposedViewModel(
        () =>
            new EventContentBodyViewModel({
                as: "div",
                includeDir: false,
                mxEvent: event,
                content: displayContent,
                stripReply: !!inReplyToId,
                linkify: true,
                renderMentionPills: true,
                highlights,
                client,
            }),
    );
    useEffect(() => {
        eventContentBodyVm.setEventContent(event, displayContent);
    }, [event, displayContent, eventContentBodyVm]);
    useEffect(() => {
        eventContentBodyVm.setHighlights(highlights);
    }, [highlights, eventContentBodyVm]);
    useEffect(() => {
        eventContentBodyVm.setStripReply(!!inReplyToId);
    }, [inReplyToId, eventContentBodyVm]);

    // Renders the embedded repost_of.content the exact same way as the main post body above (full
    // formatted_body/media/pill support per MSC4501 — "renders identically to how the original was
    // authored, not just as a plain-text stand-in") — a synthetic MatrixEvent standing in for the
    // original, since we may have no live event to render (that's the whole point of embedding it).
    const repostedMockEvent = useMemo(
        () =>
            new MatrixEvent({
                type: "m.room.message",
                sender: repostOf?.sender,
                content: repostOfContent ?? {},
                event_id: repostOf?.event_id,
                room_id: repostOf?.room_id,
                origin_server_ts: event.getTs(),
            }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [repostOf, repostOfContent],
    );
    const repostedBodyVm = useCreateAutoDisposedViewModel(
        () =>
            new EventContentBodyViewModel({
                as: "div",
                includeDir: false,
                mxEvent: repostedMockEvent,
                content: repostOfContent ?? {},
                stripReply: false,
                linkify: true,
                renderMentionPills: true,
                client,
            }),
    );
    useEffect(() => {
        repostedBodyVm.setEventContent(repostedMockEvent, repostOfContent ?? {});
    }, [repostedMockEvent, repostOfContent, repostedBodyVm]);

    // Same again for the nested original of a repost-of-a-repost (see nestedRepostRelation above) -
    // always called (hooks can't be conditional), just with an empty stand-in when there's no
    // nested post to actually show.
    const nestedSenderProfile = useLiveUserProfile(client, nestedRepostRelation?.sender);
    const nestedRepostImgRef = useRef<HTMLImageElement>(null);
    const nestedMockEvent = useMemo(
        () =>
            new MatrixEvent({
                type: "m.room.message",
                sender: nestedRepostRelation?.sender,
                content: nestedRepostContent ?? {},
                event_id: nestedRepostRelation?.event_id,
                room_id: nestedRepostRelation?.room_id,
                origin_server_ts: event.getTs(),
            }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [nestedRepostRelation, nestedRepostContent],
    );
    const nestedBodyVm = useCreateAutoDisposedViewModel(
        () =>
            new EventContentBodyViewModel({
                as: "div",
                includeDir: false,
                mxEvent: nestedMockEvent,
                content: nestedRepostContent ?? {},
                stripReply: false,
                linkify: true,
                renderMentionPills: true,
                client,
            }),
    );
    useEffect(() => {
        nestedBodyVm.setEventContent(nestedMockEvent, nestedRepostContent ?? {});
    }, [nestedMockEvent, nestedRepostContent, nestedBodyVm]);

    // Same idea as repostedMockEvent/repostedBodyVm above, but for a reply cross-posted into a
    // profile feed (rel_type: m.social.reply) — renders the original post being replied to, above
    // the reply's own real text (see the "replied to" indicator rendered further down).
    const replyCrossPostMockEvent = useMemo(
        () =>
            new MatrixEvent({
                type: "m.room.message",
                sender: replyCrossPostOf?.sender,
                content: replyCrossPostOfContent ?? {},
                event_id: replyCrossPostOf?.event_id,
                room_id: replyCrossPostOf?.room_id,
                origin_server_ts: event.getTs(),
            }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [replyCrossPostOf, replyCrossPostOfContent],
    );
    const replyCrossPostBodyVm = useCreateAutoDisposedViewModel(
        () =>
            new EventContentBodyViewModel({
                as: "div",
                includeDir: false,
                mxEvent: replyCrossPostMockEvent,
                content: replyCrossPostOfContent ?? {},
                stripReply: false,
                linkify: true,
                renderMentionPills: true,
                client,
            }),
    );
    useEffect(() => {
        replyCrossPostBodyVm.setEventContent(replyCrossPostMockEvent, replyCrossPostOfContent ?? {});
    }, [replyCrossPostMockEvent, replyCrossPostOfContent, replyCrossPostBodyVm]);

    // Haven: content.file (the standard shape for an E2EE attachment - url/key/iv/hashes, no
    // readable src of its own) has no bytes to show until they're downloaded and decrypted
    // client-side, exactly like the normal room timeline's own MImageBody/MVideoBody/MFileBody
    // already do via MediaEventHelper/DecryptFile.ts. Previously the file-attachment rendering
    // further down just ran mxcUrlToHttp on the *encrypted* mxc URL directly (same as for a real
    // content.url), which only ever produces ciphertext bytes - confirmed live 2026-07-23 that an
    // encrypted image posted from stock Element rendered correctly in the normal timeline but
    // showed as plain "image.png" text here, never even attempting to load as an image.
    // Necessarily async (and so, a hook - has to run before this component's early returns below,
    // not alongside the rest of the file-attachment derivation further down where it'd otherwise
    // belong), so decryptedFileUrl stays null (fileNode renders nothing) until it resolves.
    const [decryptedFileUrl, setDecryptedFileUrl] = useState<string | null>(null);
    useEffect(() => {
        if (!content.file) {
            setDecryptedFileUrl(null);
            return;
        }
        let cancelled = false;
        let objectUrl: string | null = null;
        decryptFile(content.file, content.info)
            .then((blob) => {
                if (cancelled) return;
                objectUrl = URL.createObjectURL(blob);
                setDecryptedFileUrl(objectUrl);
            })
            .catch((err) => {
                logger.error("Failed to decrypt attachment for social post", err);
            });
        return () => {
            cancelled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [content.file, content.info]);

    const isLegacyMessage = event.getType() === "m.room.message";
    const isNativePost = isSocialPostEventType(event.getType());
    const isPollMessage = M_POLL_START.matches(event.getType());
    // A sticker is an image in everything but its event type (m.sticker carries the same
    // url/info an m.image message does), so it goes through the image rendering below. Leaving it
    // out made a sticker sent as a post or reply simply absent from Social - a notification's link
    // to one opened its thread with the linked post nowhere in it.
    const isSticker = event.getType() === EventType.Sticker;
    // Hooks can't come after the early returns below: a post that renders and then stops (deleted,
    // say) would run fewer hooks than before, which React treats as a crash. See
    // mediaFallbackPlaceholderStyle further down for what this one is for.
    const [unratioedImageLoaded, setUnratioedImageLoaded] = useState(false);
    if (!isLegacyMessage && !isNativePost && !isPollMessage && !isSticker) return null;
    const isGallery = isGalleryMsgtype(content.msgtype);
    if (!isPollMessage && !isGallery && !body && !content.file && !content.url) return null;

    // m.audio (plain file uploads and voice messages), m.location, and polls all get the exact
    // same stock components the normal room timeline uses (via MessageEvent, which picks
    // MAudioBody vs MVoiceMessageBody vs MLocationBody vs MPollBody itself) instead of a bespoke
    // <audio> tag, no rendering at all, or a hand-rolled results UI.
    const isAudioMessage = isLegacyMessage && content.msgtype === MsgType.Audio;
    const isLocationMessage = isLegacyMessage && content.msgtype === MsgType.Location;

    const ts = event.getTs();
    const displayTs = ts ? (forceFullTimestamp ? formatFullTimestamp(ts) : formatTimestamp(ts)) : "";
    const fullTs = ts ? formatFullTimestamp(ts) : "";

    // replacingEventId() is set once matrix-js-sdk has aggregated an m.replace relation onto this
    // event - the same check stock Element's own "(edited)" marker uses. The edit event itself
    // never reaches this component (SocialHomeView/SocialRoomView's feed filters exclude it), so
    // `event` here is always the original, and event.getContent() is already showing its latest
    // edited body - this just surfaces that fact to the user with a marker to open the history.
    const isEdited = !!event.replacingEventId();
    function handleEditedMarkerClick(e: React.MouseEvent): void {
        e.stopPropagation();
        Modal.createDialog(MessageEditHistoryDialog, { mxEvent: event });
    }

    // File attachment rendering. Handles both content.file (the standard shape for an E2EE
    // attachment - our own posts/comments use this in encrypted rooms exactly like any other
    // Matrix client, via buildMediaMessageContent's own uploadFile call) and the standard
    // unencrypted m.room.message media shape (content.url + content.info.mimetype for msgtypes
    // m.image/m.video/m.audio/m.file).
    const fileUrl = content.file?.url ?? content.url;
    // Haven: some bridges (e.g. the ActivityPub bridge) copy the reposted/cross-replied-to post's
    // own attachment onto this outer wrapper event's content too - not just into
    // repost_of.content/reply_of.content - purely so a plain room-timeline view or a non-MSC4501
    // client still shows the image. isBoost's own suppression above only catches this for a *pure*
    // boost (no real caption); a quote-post/cross-reply with genuine commentary alongside the same
    // duplicated attachment isn't a boost at all, so it fell through and rendered the same image
    // twice - once here, once in the repost/reply card further down. Compared by mxc:// URL
    // (whichever of content.file.url/content.url either side actually uses) rather than by
    // reference, since these are two independently-parsed content objects that happen to describe
    // the same upload.
    const embeddedFileUrl = (c: { url?: string; file?: { url: string } } | undefined): string | undefined =>
        c?.file?.url ?? c?.url;
    const outerFileDuplicatesEmbedded =
        !!fileUrl && (fileUrl === embeddedFileUrl(repostOfContent) || fileUrl === embeddedFileUrl(replyCrossPostOfContent));
    // Per the m.room.message media spec, `filename` holds the original file name and `body`
    // becomes a user-supplied caption when it differs from `filename`. Older clients that don't
    // support captions omit `filename` and just put the file name straight in `body`. Checked
    // against `fileUrl` (either shape), not just `content.url` - an encrypted attachment has just
    // as much claim to "body is really just the filename" as an unencrypted one.
    const fileName = content.filename ?? (fileUrl ? body : "");
    const showsPostBody =
        !!displayBody &&
        !suppressBoostBody &&
        !(fileUrl && displayBody === fileName) &&
        !isLocationMessage &&
        !isPollMessage;
    // The post's text as the body below shows it (displayContent, without a reply's quoted
    // fallback), for "Translate with ..." - see MessageTranslation.tsx.
    const displayedBody = typeof displayContent?.body === "string" ? displayContent.body : "";
    const translatableText = showsPostBody
        ? mentionsAsNames(
              inReplyToId && displayedBody.startsWith("> ") ? stripReplyFallback(displayedBody) : displayedBody,
              room,
              typeof displayContent?.formatted_body === "string" ? displayContent.formatted_body : undefined,
          )
        : "";
    const fileMime =
        content.info?.mimetype ??
        (fileUrl
            ? isSticker
                ? "image/*"
                : ({ "m.image": "image/*", "m.video": "video/*", "m.audio": "audio/*" }[content.msgtype ?? ""] ?? "")
            : "");

    // decryptedFileUrl is populated by the hook further up (before this component's early returns
    // - see its own doc there for why it can't live down here alongside the rest of this
    // derivation, tempting as that placement would otherwise be).
    const httpFileUrl = content.file ? decryptedFileUrl : fileUrl ? client.mxcUrlToHttp(fileUrl) : null;

    // Haven: reserves the image/video's own aspect ratio via CSS before the actual media has
    // loaded, so the feed's height for this item is already correct on first paint instead of
    // growing once the file loads - that growth is what pushes the whole timeline (and the user's
    // scroll position within it) around mid-scroll. FeedPane's own overscan comment in
    // SocialHomeView.tsx documents the same root cause from Virtuoso's side (it currently just
    // widens the safety margin rather than fixing the shift outright). Matrix media events carry
    // their own w/h in content.info per the m.image/m.video spec (ImageInfo/VideoInfo both extend
    // ThumbnailInfo - only FileInfo/AudioInfo don't, hence the cast). Left unset (not defaulted to
    // some guessed ratio) when either dimension is missing or non-positive - a wrong reservation
    // can look worse than none, and the existing max-height/object-fit CSS already caps a
    // too-tall image regardless of whether this is set.
    const mediaInfo = content.info as { w?: number; h?: number } | undefined;
    const mediaAspectRatioStyle: React.CSSProperties | undefined =
        mediaInfo?.w && mediaInfo?.h && mediaInfo.w > 0 && mediaInfo.h > 0
            ? { aspectRatio: `${mediaInfo.w} / ${mediaInfo.h}` }
            : undefined;

    // Haven: fallback for the case mediaAspectRatioStyle's own comment above says to leave
    // unreserved - a real gap, not a hypothetical one: about 3% of images on a live instance
    // (glowers.club) have no w/h at all, because they arrive through the Fediverse bridge, which
    // doesn't populate it. "Left unset" for those meant the image's box was genuinely 0-height
    // until the file loaded, then jumped up to its full rendered size (up to 400px per
    // .social_EventTile_image's max-height) - confirmed live as the largest single contributor to
    // the feed's scroll position moving while scrolling past one of these. Unlike a guessed aspect
    // ratio (which would visibly letterbox or crop a real image rendered inside the wrong shape),
    // a plain min-height with object-fit: contain already in place can't distort the image - it
    // only affects how much it's boxed at, and that box is dropped the moment the real image
    // reports its own natural size via onLoad, so this never fights the image's real layout.
    // unratioedImageLoaded is declared above the early returns (hooks must run on every render).
    const mediaFallbackPlaceholderStyle: React.CSSProperties | undefined =
        !mediaAspectRatioStyle && !unratioedImageLoaded ? { minHeight: 240 } : undefined;
    const onUnratioedImageLoad = (): void => setUnratioedImageLoaded(true);

    // Shared by the main post's own image, and the embedded repost/reply-cross-post cards' images
    // below - same stock lightbox (ImageView) either way, just pointed at whichever image/mxEvent/
    // ref is actually being clicked.
    function openImageLightbox(
        e: React.MouseEvent,
        httpUrl: string | null,
        name: string,
        mxEvent: MatrixEvent,
        ref: React.RefObject<HTMLImageElement | null>,
    ): void {
        e.stopPropagation(); // don't trigger article click → thread view
        if (!httpUrl) return;
        const params: any = { src: httpUrl, name, mxEvent };
        if (ref.current) {
            const rect = ref.current.getBoundingClientRect();
            params.thumbnailInfo = {
                width: rect.width,
                height: rect.height,
                positionX: rect.left,
                positionY: rect.top,
            };
        }
        Modal.createDialog(ImageView, params, "mx_Dialog_lightbox", undefined, true);
    }

    function handleImageClick(e: React.MouseEvent): void {
        openImageLightbox(e, httpFileUrl, fileName || body || "Image", event, imgRef);
    }

    let fileNode: React.ReactNode = null;
    if (isGallery) {
        fileNode = <PostGallery event={event} content={content} roomContext={stockMediaRoomContext} />;
    } else if (isPollMessage) {
        // No stopPropagation here (unlike audio/location below) - a poll's only real interactive
        // elements are its <input type="radio"> options, which handleArticleClick's own
        // target.closest("button, a, input, ...") check already excludes from navigating. Blanket-
        // stopping propagation over the whole poll would make every non-interactive part of it (the
        // question text, the vote counts, the gaps between options) a dead click zone that still
        // shows the card's hover-highlight, since that's plain CSS unrelated to this handler.
        fileNode = (
            <div className="social_EventTile_mediaWrap">
                <MessageEvent mxEvent={event} />
            </div>
        );
    } else if (isLocationMessage) {
        fileNode = (
            <div className="social_EventTile_mediaWrap" onClick={(e) => e.stopPropagation()}>
                <MessageEvent mxEvent={event} />
            </div>
        );
    } else if (fileUrl && isGameFile(content)) {
        // Haven: a game (webxdc, or Flash when the build has Ruffle) plays in the post.
        fileNode = (
            <div className="social_EventTile_mediaWrap" onClick={(e) => e.stopPropagation()}>
                <WebxdcGame mxEvent={event} className="social_EventTile_webxdc" />
            </div>
        );
    } else if (httpFileUrl) {
        if (isAudioMessage) {
            // MessageEvent picks MAudioBody or MVoiceMessageBody itself (via isVoiceMessage), so
            // both plain audio-file posts and voice-message posts get the exact stock player.
            fileNode = (
                <div className="social_EventTile_mediaWrap" onClick={(e) => e.stopPropagation()}>
                    <RoomContext.Provider value={stockMediaRoomContext}>
                        <MessageEvent mxEvent={event} />
                    </RoomContext.Provider>
                </div>
            );
        } else if (fileMime.startsWith("image/")) {
            const image = (
                <img
                    ref={imgRef}
                    src={httpFileUrl}
                    alt={fileName}
                    // A sticker's body is its description, shown on hover the way the timeline does.
                    title={isSticker ? fileName : undefined}
                    className={
                        isSticker ? "social_EventTile_image social_EventTile_image--sticker" : "social_EventTile_image"
                    }
                    onClick={handleImageClick}
                    onLoad={onUnratioedImageLoad}
                    style={mediaAspectRatioStyle ?? mediaFallbackPlaceholderStyle}
                />
            );
            // A sticker keeps its own small size, with nothing behind it.
            fileNode = isSticker ? (
                <div className="social_EventTile_mediaWrap">{image}</div>
            ) : (
                <SocialMediaFrame
                    className="social_EventTile_mediaWrap"
                    info={content.info}
                    mxc={content.file ? undefined : fileUrl}
                    fallbackSrc={httpFileUrl}
                >
                    {image}
                </SocialMediaFrame>
            );
        } else if (fileMime.startsWith("video/")) {
            fileNode = (
                <SocialMediaFrame
                    className="social_EventTile_mediaWrap"
                    info={content.info}
                    mxc={content.file ? undefined : fileUrl}
                >
                    {/* stopPropagation lives on the <video> itself, not this wrapper - a narrow/
                        portrait video (object-fit: contain within a wider column) leaves real dead
                        space inside the wrapper's own box that isn't actually the player, and that
                        space should still open the thread like the rest of the card does. */}
                    {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                    <video
                        src={httpFileUrl}
                        controls
                        className="social_EventTile_video"
                        style={mediaAspectRatioStyle ?? mediaFallbackPlaceholderStyle}
                        onLoadedMetadata={onUnratioedImageLoad}
                        onClick={(e) => e.stopPropagation()}
                    />
                    <SiblingVideoPipButtons title={fileName || body || "Video"} />
                </SocialMediaFrame>
            );
        } else {
            fileNode = (
                <div className="social_EventTile_attachment" onClick={(e) => e.stopPropagation()}>
                    <a
                        href={httpFileUrl}
                        download={fileName}
                        className="social_EventTile_attachmentLink"
                    >
                        📎 {fileName}
                    </a>
                </div>
            );
        }
    }

    // URL preview: extract the first URL from the body when no file is attached. Skipped for a
    // detected boost — its body is only a matrix.to/matrix: permalink to the boosted event (see
    // isBoost above), not a real shared link, so previewing it would just be a redundant card
    // under the repost card that already renders the actual boosted content.
    const firstUrl = !fileUrl && !isGallery && !isBoost ? extractFirstUrl(body) : null;

    // Clicking the article navigates to the thread view, unless the click
    // originated from an interactive element (button, link, input), or this
    // tile IS the thread view's own focused post already (isFocused) - nothing to navigate to.
    function handleArticleClick(e: React.MouseEvent): void {
        if (!onViewThread || isFocused) return;
        const target = e.target as HTMLElement;
        if (target.closest("button, a, input, textarea, [role='button']")) return;
        // Scoped to THIS article specifically - checking merely "is there any selection anywhere on
        // the page" meant a stale selection left over from selecting text in a completely different
        // card (or a poll option's label, or anywhere else) silently blocked every click on every
        // other post until something happened to clear it, with no visual sign why (the hover
        // highlight still showed normally, since that's plain CSS unrelated to this check).
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().length > 0 && e.currentTarget.contains(sel.anchorNode)) return;

        // Navigate straight to this event, not some assumed "root" - SocialPostView resolves the
        // real ancestor chain itself (walking m.thread's event_id, which is only ever the
        // *immediate* parent per Haven's own convention, not necessarily the true root - see its
        // findThreadAncestors), and shows this event properly positioned in it either way.
        onViewThread(event, room);
    }

    // The timestamp is a real matrix.to permalink to this event (so right-click "copy link
    // address"/middle-click-to-open-in-new-tab work like any other link) - clicking it plainly
    // stays in Social, same as clicking the article body itself (handleArticleClick above), since
    // this room is already known to be a Social one. Shift forces stock Element room mode instead,
    // matching the same convention every other matrix.to link in Haven follows (see
    // permalinkRouting.ts). That's the timeline even from a Social page in the room view, where the
    // timeline's own Shift+Click then goes to Social (EventTile.tsx) - a plain Action.ViewRoom dispatch here rather than that module's own
    // tryRouteSocialRoom, since there's no "is this a social room?" to resolve: it's this one.
    function handleTimestampClick(e: React.MouseEvent): void {
        e.stopPropagation();
        e.preventDefault();
        if (e.shiftKey) {
            // forceTimeline: the room's timeline, even where profiles and groups show as their
            // Social page in the room view (openAsSocial.ts).
            defaultDispatcher.dispatch<ViewRoomPayload>({
                action: Action.ViewRoom,
                room_id: room.roomId,
                event_id: eventId,
                highlighted: true,
                forceTimeline: true,
                metricsTrigger: undefined,
            });
            return;
        }
        onViewThread?.(event, room);
    }

    // Shared by both the display name and the MXID shown beneath it - the MXID is meant to act
    // exactly like the name (same target, same navigation), just visually secondary.
    function handleSenderClick(e: React.MouseEvent): void {
        e.stopPropagation();
        onViewUser?.(event.getSender() ?? "");
    }

    // Matrix permalinks (matrix.to links to a room/user/event) in the formatted body should
    // navigate within Element, the same way they do in the normal timeline, instead of opening
    // matrix.to. Mirrors TextualBodyViewModel.onRootClick.
    function handleBodyClick(e: React.MouseEvent<HTMLDivElement>): void {
        // A user-mention pill's own onClick (usePermalink.ts) already called preventDefault +
        // dispatched Action.ViewUser by the time this bubbles up here — don't also redirect via
        // hash, which would double up with (and could race) that navigation. Event/room pills have
        // no onClick of their own (see usePermalink.ts) and fall through to the same hash-based
        // navigation as a plain matrix.to link, same as stock TextualBodyViewModel.onRootClick.
        // stopPropagation here too (not just when this function's own logic below fires) - this div
        // may be nested inside a repost/quoted card's own onClick (handleRepostCardClick /
        // handleQuotedCardClick), which would otherwise still fire on the bubble and navigate to the
        // reposted post's own thread instead of respecting whatever the pill click just did.
        if (e.defaultPrevented) {
            e.stopPropagation();
            return;
        }
        let target = e.target as HTMLElement | null;
        if ((target as HTMLElement | null)?.dataset?.[LINKIFIED_DATA_ATTRIBUTE]) return;
        if (target?.nodeName !== "A") target = target?.closest("a") ?? null;
        if (!target) return;

        const href = (target as HTMLAnchorElement).href;

        // An event permalink into one of our own profile/group rooms should open that room's
        // Social page instead of switching back to the regular room timeline to show the raw
        // event — see MSC4501.
        const parts = parsePermalink(href);

        // A user permalink/pill should always navigate to their Social profile (or the "no
        // profile" placeholder), same as clicking their name elsewhere — never fall through to
        // the default hash-based navigation below, which would kick the app out of Social into
        // regular chat mode to show that user. Covers a pill whose RoomMember never resolved
        // (see usePermalink.ts — its onClick is only wired once member resolves, so an
        // unresolved pill's click reaches here unprevented) just as much as a bare matrix.to user
        // link with no pill at all; SocialHomeView's own Action.ViewUser listener only ever
        // catches the resolved-pill case.
        if (parts?.userId && onViewUser) {
            e.preventDefault();
            e.stopPropagation();
            onViewUser(parts.userId);
            return;
        }

        // Was a hand-rolled, synchronous-only version of this exact check before (fixed) - only
        // ever recognized a target room as social if client.getRoom() already had it loaded
        // locally, so on a fresh cache/session (this room not yet synced in, even though it's a
        // real Social room the summary check below would confirm) it silently fell straight
        // through to the plain hash-navigation fallback below, landing in the regular Element room
        // view instead of Social. tryRouteSocialPermalink is the shared, more robust version used
        // everywhere else a permalink can be clicked (room topics, Linkify) - it has that same
        // fast synchronous path, but also retries via an async room-summary check (MSC3266) for a
        // room that isn't loaded locally yet, exactly the case that was falling through here.
        if (tryRouteSocialPermalink(e, href)) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }

        const localHref = tryTransformPermalinkToLocalHref(href);
        if (localHref !== href) {
            e.preventDefault();
            e.stopPropagation();
            window.location.hash = localHref;
        }
    }

    // Built once and placed in one of two spots below depending on `isFocused`: its usual place in
    // the header (top-right, every other tile) or, for the thread view's own focused post, moved
    // down between the post's own content and the line dividing it from the action bar instead
    // (see &_timestampBottom's own CSS comment).
    const timestampNode = eventId ? (
        <a
            href={(() => {
                // .load() populates via candidates from room state - see the boost permalink's own
                // identical comment above for why this can't be skipped.
                const creator = new RoomPermalinkCreator(room);
                creator.load();
                return creator.forEvent(eventId);
            })()}
            className="social_EventTile_timestampLink"
            onClick={handleTimestampClick}
        >
            <time
                className="social_EventTile_timestamp"
                dateTime={new Date(ts).toISOString()}
                title={fullTs}
            >
                {displayTs}
            </time>
        </a>
    ) : (
        <time
            className="social_EventTile_timestamp"
            dateTime={new Date(ts).toISOString()}
            title={fullTs}
        >
            {displayTs}
        </time>
    );

    return (
        // Media in the post can be gone back to from the picture-in-picture player.
        <PipOriginContext.Provider value={pipOriginOf(event)}>
        <article
            className={`social_EventTile${onViewThread && !isFocused ? " social_EventTile--clickable" : ""}${isHighlighted ? " social_EventTile--highlighted" : ""}${flat ? " social_EventTile--flat" : ""}${isFocused ? " social_EventTile--focused" : ""}`}
            // For scrolling to it, as a profile's jump to its first unread post does (SocialRoomView).
            data-event-id={event.getId()}
            onClick={handleArticleClick}
            onContextMenu={handleArticleContextMenu}
        >
            {emojiMenu && (
                // Clicks in the menu, which React passes up to here, aren't clicks on the post.
                <div onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
                    <SocialMessageContextMenu
                        {...aboveRightOf({ left: emojiMenu.left, top: emojiMenu.top, bottom: emojiMenu.top })}
                        mxEvent={event}
                        permalinkCreator={new RoomPermalinkCreator(room)}
                        onFinished={() => setEmojiMenu(null)}
                        rightClick={true}
                        inlineImage={emojiMenu.image}
                        reactions={reactions}
                        onEdit={canEdit ? openEditDialog : undefined}
                        translatableText={translatableText}
                    />
                </div>
            )}
            {/* Room name badge — top-left, X/Twitter community style. Plain click's onRoomClick
                jumps within Social to this event's own room's page - a no-op whenever that's
                already the room being shown (e.g. every tile in SocialPostView, since thread
                relations never cross rooms - see its own comment), which is the common case here.
                Shift+Click instead opens this room in the regular chat view (same house
                convention as handleTimestampClick above and SocialRoomView's own name button) -
                the only way to reach regular chat from here when this room isn't recognized as a
                Social profile/group at all, since SocialRoomView's own header (with that same
                Shift+Click escape hatch) never renders while a thread/post sub-view is active. */}
            {!hideRoomName && (
                <div className="social_EventTile_roomLabel">
                    {onRoomClick ? (
                        <button
                            className="social_EventTile_roomLabelBtn"
                            onClick={(e) => {
                                e.stopPropagation();
                                if (e.shiftKey) {
                                    defaultDispatcher.dispatch<ViewRoomPayload>({
                                        action: Action.ViewRoom,
                                        room_id: room.roomId,
                                        event_id: eventId,
                                        highlighted: true,
                                        forceTimeline: true,
                                        metricsTrigger: undefined,
                                    });
                                    return;
                                }
                                handleRoomClick();
                            }}
                        >
                            {room.name}
                        </button>
                    ) : (
                        <span className="social_EventTile_roomLabelText">{room.name}</span>
                    )}
                </div>
            )}

            {/* Header: avatar + sender info + timestamp + "..." menu */}
            <div className="social_EventTile_header">
                <button
                    className="social_EventTile_avatarBtn"
                    onClick={(e) => {
                        e.stopPropagation();
                        onOpenUserPanel?.(event.getSender() ?? "", room);
                    }}
                    title={event.getSender() ?? undefined}
                >
                    {perMessageAvatarUrl !== undefined ? (
                        <BaseAvatar
                            name={senderDisplayName ?? "?"}
                            idName={perMessageProfile?.id}
                            url={perMessageAvatarUrl ? (client.mxcUrlToHttp(perMessageAvatarUrl, 40, 40, "crop") ?? undefined) : undefined}
                            size="40px"
                        />
                    ) : sender?.getMxcAvatarUrl() ? (
                        <MemberAvatar member={sender} size="40px" />
                    ) : (
                        <BaseAvatar
                            name={senderDisplayName ?? "?"}
                            idName={event.getSender() ?? undefined}
                            url={senderAvatarMxc ? (client.mxcUrlToHttp(senderAvatarMxc, 40, 40, "crop") ?? undefined) : undefined}
                            size="40px"
                        />
                    )}
                </button>
                <div className="social_EventTile_sender">
                    <div className="social_EventTile_senderNameRow">
                        <button
                            className={`social_EventTile_senderName ${colorClassForId(event.getSender() ?? "")}`}
                            onClick={handleSenderClick}
                            title={event.getSender() ?? undefined}
                        >
                            {senderDisplayNameHtml ? (
                                <span
                                    aria-label={senderDisplayName}
                                    dangerouslySetInnerHTML={{ __html: senderDisplayNameHtml }}
                                />
                            ) : (
                                senderDisplayName
                            )}
                        </button>
                    </div>
                    {/* MXID, e.g. @user:server, or the handle the bridge vouched for in its place
                        (with the MXID as its tooltip) - acts exactly like the display name above
                        (same onClick), just visually secondary. Ellipsis-clipped via its own CSS rather
                        than shown in full, since a long server name would otherwise push the
                        edited-marker/timestamp/menu button further right or wrap the header. After
                        it, their network's icon, linking to their profile there. */}
                    <div className="social_EventTile_senderIdRow">
                        {senderVerifiedHandle ? (
                            <Tooltip label={event.getSender() ?? ""}>
                                <button className="social_EventTile_senderMxid" onClick={handleSenderClick}>
                                    {senderVerifiedHandle}
                                </button>
                            </Tooltip>
                        ) : (
                            <button
                                className="social_EventTile_senderMxid"
                                onClick={handleSenderClick}
                                title={event.getSender() ?? undefined}
                            >
                                {event.getSender()}
                            </button>
                        )}
                        <ExternalHandleIcon
                            externalHandle={liveSenderProfile?.externalHandle}
                            linked
                            handleShown={!!senderVerifiedHandle}
                        />
                    </div>
                </div>
                {isEdited && (
                    <button
                        className="social_EventTile_editedMarker"
                        onClick={handleEditedMarkerClick}
                        title="View edit history"
                    >
                        <EditIcon />
                        Edited
                    </button>
                )}
                {/* Every tile but the thread view's own focused post shows its timestamp here, top-
                    right - that one moves it down next to the action bar instead, see
                    &_timestampBottom further down. */}
                {!isFocused && timestampNode}

                {/* "..." menu — the exact same MessageContextMenu used for messages in the stock
                    room timeline, so every option it offers (view source, pin, forward, etc.)
                    comes for free instead of us reimplementing a subset of it. */}
                <div className="social_EventTile_menuWrap">
                    <button
                        ref={menuHandle}
                        className="social_EventTile_menuBtn"
                        onClick={(e) => { e.stopPropagation(); openMenu(); }}
                        aria-label="Post options"
                        aria-haspopup="true"
                        aria-expanded={menuDisplayed}
                    >
                        ⋯
                    </button>
                    {menuDisplayed && menuHandle.current && (
                        <SocialMessageContextMenu
                            {...toRightOf(menuHandle.current.getBoundingClientRect())}
                            mxEvent={event}
                            permalinkCreator={new RoomPermalinkCreator(room)}
                            onFinished={closeMenu}
                            // Haven: without this, MessageContextMenu's own inherited
                            // reactionsButton guard (`if (reactions && getReactionGroups(...))`)
                            // never renders the "Reactions" item at all.
                            reactions={reactions}
                            onEdit={canEdit ? openEditDialog : undefined}
                            translatableText={translatableText}
                        />
                    )}
                </div>
            </div>

            {/* "In reply to" indicator (when m.in_reply_to is present) - skipped in a thread view
                (`flat`, see that prop's own doc): every tile there already sits directly beneath
                whatever it's replying to (an ancestor above it, the focused post, or another reply
                connected by a line - see SocialPostView.tsx's own header comment), so a text line
                pointing at the same thing is redundant there in a way it isn't on the Feed/a room
                view/a profile, where a reply can show up with nothing else around it for context. */}
            {inReplyToId && !flat && (
                <RepliedToIndicator
                    eventId={inReplyToId}
                    room={room}
                    fallbackSender={replyFallbackSender}
                    onViewThread={onViewThread}
                />
            )}

            {/* Post body — suppressed for plain media messages where the "body" is just the filename,
                for location messages and polls (MessageEvent's MLocationBody/MPollBody below is the
                whole body, same as the stock room timeline), and for a detected boost with no real
                caption of its own (its body is only a permalink, per MSC4501 — not meant to be read
                as commentary; see the "Reposted" label below instead) — unless it has a
                real caption worth keeping (HTML or plain-text), see boostHasCaption above. */}
            {showsPostBody && (
                <div key={pillsGeneration} className="social_EventTile_body" onClick={handleBodyClick}>
                    <EventContentBodyView vm={eventContentBodyVm} as="div" />
                </div>
            )}
            {/* Haven: "Translate with ..." under the post's text. */}
            {showsPostBody && <MessageTranslation text={translatableText} />}

            {/* Haven: a quote post or cross-posted reply's own media (or link preview) goes under its
                words and above the post it quotes or replies to. The same conditions as further down. */}
            {(repostOf || replyCrossPostOf) && !isBoost && !outerFileDuplicatesEmbedded && fileNode}
            {(repostOf || replyCrossPostOf) && !isBoost && firstUrl && <UrlPreview url={firstUrl} ts={ts} />}

            {/* Embedded reposted post (m.social.repost_of — covers boosts, retweets, and quote-posts).
                Body/formatted_body render via repostedBodyVm — the same EventContentBodyView
                machinery as the main post above — rather than a plain-text stand-in, per MSC4501.
                Media detection below only covers the two shapes SocialEventTile already knows how
                to render (custom `file`, and standard m.room.message url/info); repostOf.content
                itself still carries every field from the original regardless of which of those
                this component bothers to specially render, same limitation the main post has. */}
            {repostOf && (
                <BoostedIndicator
                    eventId={repostOf.event_id}
                    roomId={repostOf.room_id}
                    via={repostOf.via}
                    targetKind={isNestedRepost ? "repost" : "post"}
                    originalSenderName={repostedSenderProfile?.displayName || repostOf.displayname || "unknown"}
                    embedded={
                        repostOfContent
                            ? {
                                  sender: repostOf.sender,
                                  displayname: repostOf.displayname,
                                  // Same media-vs-text content_inline reasoning as the repost card's
                                  // own body below: only a MEDIA post's content_inline body is just
                                  // backwards-compat filler (a filename/permalink) - a plain-text
                                  // repost's content_inline body is the whole original post. A
                                  // genuine MSC4501 body/formatted_body override is never filler
                                  // though (see hasPostBodyOverride) - always show that regardless
                                  // of media.
                                  body:
                                      repostOf.content_inline &&
                                      !hasPostBodyOverride(repostOfSourceContent) &&
                                      ((repostOfContent as { url?: string; file?: { url: string } }).url ||
                                          (repostOfContent as { url?: string; file?: { url: string } }).file?.url)
                                          ? undefined
                                          : (repostOfContent as { body?: string }).body,
                              }
                            : undefined
                    }
                    onViewThread={onViewThread}
                />
            )}
            {repostOf && (() => {
                // repostOfContent can be missing (older data sent before this schema existed, or a
                // malformed content_inline: true with nothing to actually fall back to) — fall
                // back to {} rather than crashing on it.
                const repostedMedia = (repostOfContent ?? {}) as {
                    body?: string;
                    url?: string;
                    filename?: string;
                    info?: { mimetype?: string; w?: number; h?: number };
                    file?: { url: string; name: string; mimetype: string };
                };
                const repostedFileUrl = repostedMedia.file?.url ?? repostedMedia.url;
                const repostedHttpUrl = repostedFileUrl ? client.mxcUrlToHttp(repostedFileUrl) : null;
                const repostedMime = repostedMedia.file?.mimetype ?? repostedMedia.info?.mimetype ?? "";
                // Haven: see mediaAspectRatioStyle's own doc above for why this is here.
                const repostedAspectRatioStyle: React.CSSProperties | undefined =
                    repostedMedia.info?.w && repostedMedia.info?.h && repostedMedia.info.w > 0 && repostedMedia.info.h > 0
                        ? { aspectRatio: `${repostedMedia.info.w} / ${repostedMedia.info.h}` }
                        : undefined;
                // Haven: MSC4144 per-message profile on the *reposted* post itself (e.g. a
                // Fediverse bridge puppet posting as a single account but per-message-profiling
                // each remote author) - takes priority over the repost relation's own embedded
                // sender snapshot below, same field-level fallback rules as the main tile header.
                const repostedPerMessageProfile = getPerMessageProfileFromContent(repostOfContent);
                const repostedPerMessageAvatarUrl = resolvePerMessageAvatarUrl(repostedPerMessageProfile);
                // Clicking the card navigates to the reposted post itself (same target
                // BoostedIndicator's own link above already uses for a boost) rather than
                // swallowing the click entirely - only genuinely interactive children (the media
                // player, an image opening its lightbox) still need their own stopPropagation,
                // which they already have further down.
                const handleRepostCardClick = (e: React.MouseEvent): void => {
                    if (!onViewThread) return;
                    // Reposts/boosts exist precisely to surface content from rooms the viewer likely
                    // hasn't joined - the original bug here required client.getRoom() to already
                    // have it, which silently did nothing for exactly the common case, and worse,
                    // let the click bubble up to the outer article's own onViewThread (opening the
                    // repost's own thread instead of the reposted post). stopPropagation
                    // unconditionally up front prevents that regardless of what
                    // resolveAndOpenPost below ends up doing (peek/join/knock/private modal).
                    e.stopPropagation();
                    resolveAndOpenPost(client, repostOf.room_id, repostOf.event_id, repostedMockEvent, onViewThread, repostOf.via);
                };
                return (
                    <div
                        className={`social_EventTile_repostCard${onViewThread ? " social_EventTile_repostCard--clickable" : ""}`}
                        onClick={handleRepostCardClick}
                    >
                        <RepostVerificationBadge
                            client={client}
                            roomId={repostOf.room_id}
                            eventId={repostOf.event_id}
                            embeddedSource={repostOfSourceContent}
                            contentInline={repostOf.content_inline}
                            autoVerify={isFocused}
                            controlRef={repostCardVerification}
                        />
                        <div className="social_EventTile_repostCard_header">
                            {repostedPerMessageAvatarUrl !== undefined
                                ? repostedPerMessageAvatarUrl && (
                                      <img
                                          className="social_EventTile_repostCard_avatar"
                                          src={client.mxcUrlToHttp(repostedPerMessageAvatarUrl, 24, 24, "crop") ?? ""}
                                          alt=""
                                      />
                                  )
                                : repostedSenderProfile?.avatarUrl && (
                                      <img
                                          className="social_EventTile_repostCard_avatar"
                                          src={client.mxcUrlToHttp(repostedSenderProfile.avatarUrl, 24, 24, "crop") ?? ""}
                                          alt=""
                                      />
                                  )}
                            <span className="social_EventTile_repostCard_sender">
                                {repostedPerMessageProfile?.displayname ||
                                    repostedSenderProfile?.displayName ||
                                    repostOf.displayname ||
                                    repostOf.sender}
                            </span>
                            <ExternalHandleIcon externalHandle={repostedSenderProfile?.externalHandle} />
                        </div>
                        {/* For a MEDIA post (repostedFileUrl below), content_inline's body is
                            usually the *outer* boost event's own MSC4501 backwards-compat fallback
                            text (a filename or plain permalink) - not a real caption - UNLESS a
                            genuine org.matrix.msc4501.social.body/formatted_body override is
                            present (hasPostBodyOverride), which always trumps stock body/
                            formatted_body and is never filler, media or not. For a plain TEXT
                            repost (no media at all), content_inline's body genuinely *is* the whole
                            original post - there's nothing else it could be showing instead - just
                            with a trailing backwards-compat permalink appended for non-MSC4501
                            clients that EventContentBodyView won't even render (it prefers
                            formatted_body, which never includes that trailing link, over the plain
                            body used here only to decide whether to render anything at all).
                            Wrongly hiding this too (matching the media case) is what made a
                            plain-text repost's card show just the sender name with no content
                            underneath. */}
                        {/* For a repost of a repost (isNestedRepost), this card is the middle
                            reposter's - the snapshot's own body/media are the nested original's
                            (rendered in the nested card below instead), except for a genuine caption
                            the middle reposter added themselves alongside a non-content_inline
                            relation (middleHasOwnContent + an actual MSC4501 body override, never
                            the stock permalink fallback). */}
                        {repostedMedia.body &&
                            showsMiddleRepostBody(nestedRepost, repostOfSourceContent) &&
                            (!repostOf.content_inline ||
                                !repostedFileUrl ||
                                hasPostBodyOverride(repostOfSourceContent)) && (
                            <div className="social_EventTile_repostCard_body" onClick={handleBodyClick}>
                                <EventContentBodyView vm={repostedBodyVm} as="div" />
                            </div>
                        )}
                        {showsMiddleRepostMedia(nestedRepost) && (
                            <PostGallery event={repostedMockEvent} content={repostOfContent} roomContext={stockMediaRoomContext} />
                        )}
                        {repostedHttpUrl &&
                            showsMiddleRepostMedia(nestedRepost) &&
                            (repostedMime.startsWith("image/") ? (
                                <SocialMediaFrame
                                    className="social_EventTile_repostCard_media"
                                    info={repostedMedia.info}
                                    mxc={repostedFileUrl}
                                >
                                    <img
                                        ref={repostImgRef}
                                        src={repostedHttpUrl}
                                        alt={repostedMedia.file?.name ?? repostedMedia.filename ?? ""}
                                        className="social_EventTile_repostCard_image"
                                        onClick={(e) =>
                                            openImageLightbox(
                                                e,
                                                repostedHttpUrl,
                                                repostedMedia.file?.name ?? repostedMedia.filename ?? repostedMedia.body ?? "Image",
                                                repostedMockEvent,
                                                repostImgRef,
                                            )
                                        }
                                        style={repostedAspectRatioStyle}
                                    />
                                </SocialMediaFrame>
                            ) : repostedMime.startsWith("video/") ? (
                                <SocialMediaFrame
                                    className="social_EventTile_repostCard_media"
                                    info={repostedMedia.info}
                                    mxc={repostedFileUrl}
                                >
                                    {/* stopPropagation lives on the <video> itself - see the plain
                                        post's own identical comment above for why. */}
                                    {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                                    <video
                                        src={repostedHttpUrl}
                                        controls
                                        className="social_EventTile_repostCard_video"
                                        style={repostedAspectRatioStyle}
                                        onClick={(e) => e.stopPropagation()}
                                    />
                                    <SiblingVideoPipButtons
                                        title={repostedMedia.filename ?? repostedMedia.body ?? "Video"}
                                    />
                                </SocialMediaFrame>
                            ) : null)}
                        {/* Repost of a repost: the nested original, one level deep - see
                            nestedRepostRelation's own doc. Same header line + card treatment as the
                            outer relation, just inside this card. */}
                        {isNestedRepost && nestedRepostRelation && (() => {
                            const nestedMedia = (nestedRepostContent ?? {}) as {
                                body?: string;
                                url?: string;
                                filename?: string;
                                info?: { mimetype?: string; w?: number; h?: number };
                                file?: { url: string; name: string; mimetype: string };
                            };
                            const nestedFileUrl = nestedMedia.file?.url ?? nestedMedia.url;
                            const nestedHttpUrl = nestedFileUrl ? client.mxcUrlToHttp(nestedFileUrl) : null;
                            const nestedMime = nestedMedia.file?.mimetype ?? nestedMedia.info?.mimetype ?? "";
                            const nestedAspectRatioStyle: React.CSSProperties | undefined =
                                nestedMedia.info?.w &&
                                nestedMedia.info?.h &&
                                nestedMedia.info.w > 0 &&
                                nestedMedia.info.h > 0
                                    ? { aspectRatio: `${nestedMedia.info.w} / ${nestedMedia.info.h}` }
                                    : undefined;
                            const nestedPerMessageProfile = getPerMessageProfileFromContent(nestedRepostContent);
                            const nestedPerMessageAvatarUrl = resolvePerMessageAvatarUrl(nestedPerMessageProfile);
                            const handleNestedCardClick = (e: React.MouseEvent): void => {
                                // Always stop here - this card sits inside the middle reposter's own
                                // clickable card, whose handler would otherwise navigate to *that* post.
                                e.stopPropagation();
                                if (!onViewThread) return;
                                resolveAndOpenPost(
                                    client,
                                    nestedRepostRelation.room_id,
                                    nestedRepostRelation.event_id,
                                    nestedMockEvent,
                                    onViewThread,
                                    nestedRepostRelation.via,
                                );
                            };
                            return (
                                <div className="social_EventTile_repostCard_nestedWrap">
                                    <BoostedIndicator
                                        eventId={nestedRepostRelation.event_id}
                                        roomId={nestedRepostRelation.room_id}
                                        via={nestedRepostRelation.via}
                                        originalSenderName={
                                            nestedSenderProfile?.displayName ||
                                            nestedRepostRelation.displayname ||
                                            "unknown"
                                        }
                                        embedded={{
                                            sender: nestedRepostRelation.sender,
                                            displayname: nestedRepostRelation.displayname,
                                            body:
                                                nestedRepostRelation.content_inline &&
                                                !hasPostBodyOverride(nestedRepostSourceContent) &&
                                                nestedFileUrl
                                                    ? undefined
                                                    : nestedMedia.body,
                                        }}
                                        onViewThread={onViewThread}
                                    />
                                    <div
                                        className={`social_EventTile_repostCard social_EventTile_repostCard--nested${onViewThread ? " social_EventTile_repostCard--clickable" : ""}`}
                                        onClick={handleNestedCardClick}
                                    >
                                        <RepostVerificationBadge
                                            client={client}
                                            roomId={nestedRepostRelation.room_id}
                                            eventId={nestedRepostRelation.event_id}
                                            embeddedSource={nestedRepostSourceContent}
                                            contentInline={nestedRepostRelation.content_inline}
                                            autoVerify={isFocused}
                                        />
                                        <div className="social_EventTile_repostCard_header">
                                            {nestedPerMessageAvatarUrl !== undefined
                                                ? nestedPerMessageAvatarUrl && (
                                                      <img
                                                          className="social_EventTile_repostCard_avatar"
                                                          src={client.mxcUrlToHttp(nestedPerMessageAvatarUrl, 24, 24, "crop") ?? ""}
                                                          alt=""
                                                      />
                                                  )
                                                : nestedSenderProfile?.avatarUrl && (
                                                      <img
                                                          className="social_EventTile_repostCard_avatar"
                                                          src={client.mxcUrlToHttp(nestedSenderProfile.avatarUrl, 24, 24, "crop") ?? ""}
                                                          alt=""
                                                      />
                                                  )}
                                            <span className="social_EventTile_repostCard_sender">
                                                {nestedPerMessageProfile?.displayname ||
                                                    nestedSenderProfile?.displayName ||
                                                    nestedRepostRelation.displayname ||
                                                    nestedRepostRelation.sender}
                                            </span>
                                            <ExternalHandleIcon externalHandle={nestedSenderProfile?.externalHandle} />
                                        </div>
                                        {nestedMedia.body &&
                                            (!nestedRepostRelation.content_inline ||
                                                !nestedFileUrl ||
                                                hasPostBodyOverride(nestedRepostSourceContent)) && (
                                            <div className="social_EventTile_repostCard_body" onClick={handleBodyClick}>
                                                <EventContentBodyView vm={nestedBodyVm} as="div" />
                                            </div>
                                        )}
                                        <PostGallery event={nestedMockEvent} content={nestedRepostContent} roomContext={stockMediaRoomContext} />
                                        {nestedHttpUrl &&
                                            (nestedMime.startsWith("image/") ? (
                                                <SocialMediaFrame
                                                    className="social_EventTile_repostCard_media"
                                                    info={nestedMedia.info}
                                                    mxc={nestedFileUrl}
                                                >
                                                    <img
                                                        ref={nestedRepostImgRef}
                                                        src={nestedHttpUrl}
                                                        alt={nestedMedia.file?.name ?? nestedMedia.filename ?? ""}
                                                        className="social_EventTile_repostCard_image"
                                                        onClick={(e) =>
                                                            openImageLightbox(
                                                                e,
                                                                nestedHttpUrl,
                                                                nestedMedia.file?.name ?? nestedMedia.filename ?? nestedMedia.body ?? "Image",
                                                                nestedMockEvent,
                                                                nestedRepostImgRef,
                                                            )
                                                        }
                                                        style={nestedAspectRatioStyle}
                                                    />
                                                </SocialMediaFrame>
                                            ) : nestedMime.startsWith("video/") ? (
                                                <SocialMediaFrame
                                                    className="social_EventTile_repostCard_media"
                                                    info={nestedMedia.info}
                                                    mxc={nestedFileUrl}
                                                >
                                                    {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                                                    <video
                                                        src={nestedHttpUrl}
                                                        controls
                                                        className="social_EventTile_repostCard_video"
                                                        style={nestedAspectRatioStyle}
                                                        onClick={(e) => e.stopPropagation()}
                                                    />
                                                    <SiblingVideoPipButtons
                                                        title={nestedMedia.filename ?? nestedMedia.body ?? "Video"}
                                                    />
                                                </SocialMediaFrame>
                                            ) : null)}
                                    </div>
                                </div>
                            );
                        })()}
                    </div>
                );
            })()}

            {/* "Replied to" indicator for a cross-posted reply (rel_type: m.social.reply), right above
                the card of the post it replies to (below this reply's own text and media), as a
                quote post's repost line sits above its card. Shown in a thread view too: unlike an
                in-room reply's line, the post it names isn't the one above it there. */}
            {replyCrossPostOf && (
                <RepliedToProfileIndicator
                    eventId={replyCrossPostOf.event_id}
                    roomId={replyCrossPostOf.room_id}
                    via={replyCrossPostOf.via}
                    originalSenderName={replyCrossPostOf.displayname ?? replyCrossPostOf.sender}
                    embedded={
                        replyCrossPostOfContent
                            ? {
                                  sender: replyCrossPostOf.sender,
                                  displayname: replyCrossPostOf.displayname,
                                  // Same media-vs-text content_inline reasoning as the quote card's
                                  // own body further down: only a MEDIA post's content_inline body
                                  // is just backwards-compat filler - a plain-text quoted reply's
                                  // content_inline body is the whole original post. A genuine
                                  // MSC4501 body/formatted_body override is never filler though
                                  // (see hasPostBodyOverride) - always show that regardless of media.
                                  body:
                                      replyCrossPostOf.content_inline &&
                                      !hasPostBodyOverride(replyCrossPostOfSourceContent) &&
                                      ((replyCrossPostOfContent as { url?: string; file?: { url: string } }).url ||
                                          (replyCrossPostOfContent as { url?: string; file?: { url: string } }).file
                                              ?.url)
                                          ? undefined
                                          : (replyCrossPostOfContent as { body?: string }).body,
                              }
                            : undefined
                    }
                    onViewThread={onViewThread}
                />
            )}

            {/* Quoted original for a cross-posted reply (rel_type: m.social.reply) — same card
                treatment as a repost/quote-post's own embedded original, per MSC4501 ("using
                relates_to.content for the referenced post the same way a quote-post does"). */}
            {replyCrossPostOf && (() => {
                const quotedMedia = (replyCrossPostOfContent ?? {}) as {
                    body?: string;
                    url?: string;
                    filename?: string;
                    info?: { mimetype?: string; w?: number; h?: number };
                    file?: { url: string; name: string; mimetype: string };
                };
                const quotedFileUrl = quotedMedia.file?.url ?? quotedMedia.url;
                const quotedHttpUrl = quotedFileUrl ? client.mxcUrlToHttp(quotedFileUrl) : null;
                const quotedMime = quotedMedia.file?.mimetype ?? quotedMedia.info?.mimetype ?? "";
                // Haven: see mediaAspectRatioStyle's own doc above for why this is here.
                const quotedAspectRatioStyle: React.CSSProperties | undefined =
                    quotedMedia.info?.w && quotedMedia.info?.h && quotedMedia.info.w > 0 && quotedMedia.info.h > 0
                        ? { aspectRatio: `${quotedMedia.info.w} / ${quotedMedia.info.h}` }
                        : undefined;
                // Haven: MSC4144 per-message profile on the quoted original - same as the repost
                // card's own handling above, avatar included.
                const quotedPerMessageProfile = getPerMessageProfileFromContent(replyCrossPostOfContent);
                const quotedPerMessageAvatarUrl = resolvePerMessageAvatarUrl(quotedPerMessageProfile);
                const quotedAvatarUrl =
                    quotedPerMessageAvatarUrl !== undefined
                        ? quotedPerMessageAvatarUrl
                        : replyCrossPostSenderProfile?.avatarUrl;
                const handleQuotedCardClick = (e: React.MouseEvent): void => {
                    if (!onViewThread) return;
                    // See handleRepostCardClick's own comment above for why this can't require
                    // client.getRoom() to already have the room, and why stopPropagation needs to
                    // run unconditionally up front rather than only once a target room is found.
                    e.stopPropagation();
                    resolveAndOpenPost(
                        client,
                        replyCrossPostOf.room_id,
                        replyCrossPostOf.event_id,
                        replyCrossPostMockEvent,
                        onViewThread,
                        replyCrossPostOf.via,
                    );
                };
                return (
                    <div
                        className={`social_EventTile_repostCard${onViewThread ? " social_EventTile_repostCard--clickable" : ""}`}
                        onClick={handleQuotedCardClick}
                    >
                        <RepostVerificationBadge
                            client={client}
                            roomId={replyCrossPostOf.room_id}
                            eventId={replyCrossPostOf.event_id}
                            embeddedSource={replyCrossPostOfSourceContent}
                            contentInline={replyCrossPostOf.content_inline}
                            autoVerify={isFocused}
                        />
                        <div className="social_EventTile_repostCard_header">
                            {quotedAvatarUrl && (
                                <img
                                    className="social_EventTile_repostCard_avatar"
                                    src={client.mxcUrlToHttp(quotedAvatarUrl, 24, 24, "crop") ?? ""}
                                    alt=""
                                />
                            )}
                            <span className="social_EventTile_repostCard_sender">
                                {quotedPerMessageProfile?.displayname ||
                                    replyCrossPostSenderProfile?.displayName ||
                                    replyCrossPostOf.displayname ||
                                    replyCrossPostOf.sender}
                            </span>
                            <ExternalHandleIcon externalHandle={replyCrossPostSenderProfile?.externalHandle} />
                        </div>
                        {/* Same media-vs-text content_inline reasoning as the repost card above -
                            only hide this body when there's real media (quotedFileUrl) to show
                            instead and no genuine MSC4501 body/formatted_body override
                            (hasPostBodyOverride) is present; a plain-text quoted reply's
                            content_inline body is the whole original post, not just
                            backwards-compat filler, and an override always trumps regardless of
                            media. */}
                        {quotedMedia.body &&
                            (!replyCrossPostOf.content_inline ||
                                !quotedFileUrl ||
                                hasPostBodyOverride(replyCrossPostOfSourceContent)) && (
                            <div className="social_EventTile_repostCard_body" onClick={handleBodyClick}>
                                <EventContentBodyView vm={replyCrossPostBodyVm} as="div" />
                            </div>
                        )}
                        <PostGallery event={replyCrossPostMockEvent} content={replyCrossPostOfContent} roomContext={stockMediaRoomContext} />
                        {quotedHttpUrl &&
                            (quotedMime.startsWith("image/") ? (
                                <SocialMediaFrame
                                    className="social_EventTile_repostCard_media"
                                    info={quotedMedia.info}
                                    mxc={quotedFileUrl}
                                >
                                    <img
                                        ref={quotedImgRef}
                                        src={quotedHttpUrl}
                                        alt={quotedMedia.file?.name ?? quotedMedia.filename ?? ""}
                                        className="social_EventTile_repostCard_image"
                                        onClick={(e) =>
                                            openImageLightbox(
                                                e,
                                                quotedHttpUrl,
                                                quotedMedia.file?.name ?? quotedMedia.filename ?? quotedMedia.body ?? "Image",
                                                replyCrossPostMockEvent,
                                                quotedImgRef,
                                            )
                                        }
                                        style={quotedAspectRatioStyle}
                                    />
                                </SocialMediaFrame>
                            ) : quotedMime.startsWith("video/") ? (
                                <SocialMediaFrame
                                    className="social_EventTile_repostCard_media"
                                    info={quotedMedia.info}
                                    mxc={quotedFileUrl}
                                >
                                    {/* stopPropagation lives on the <video> itself - see the plain
                                        post's own identical comment above for why. */}
                                    {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                                    <video
                                        src={quotedHttpUrl}
                                        controls
                                        className="social_EventTile_repostCard_video"
                                        style={quotedAspectRatioStyle}
                                        onClick={(e) => e.stopPropagation()}
                                    />
                                </SocialMediaFrame>
                            ) : null)}
                    </div>
                );
            })()}

            {/* Embedded media or download link — suppressed for a detected boost (see isBoost's own
                doc) or whenever the outer attachment is a duplicate of the one already shown in
                the repost/reply card above (see outerFileDuplicatesEmbedded's own doc) - either
                way, showing it here too would just be the same image/video rendered twice. */}
            {!isBoost && !repostOf && !replyCrossPostOf && !outerFileDuplicatesEmbedded && fileNode}

            {/* Rich URL preview when no file is attached */}
            {!isBoost && !repostOf && !replyCrossPostOf && firstUrl && <UrlPreview url={firstUrl} ts={ts} />}

            {/* Order swapped for the thread view's own focused post - timestamp above the reaction
                shelf there, instead of below it like every other tile (see timestampNode's own
                comment above for why that tile alone gets a second, relocated timestamp at all). */}
            {isFocused && <div className="social_EventTile_timestampBottom">{timestampNode}</div>}

            <div className="social_EventTile_reactionsWrap" onClick={(e) => e.stopPropagation()}>
                <SocialReactionsRow
                    client={client}
                    mxEvent={event}
                    reactions={reactions}
                    canReact={canReact}
                    canSelfRedact={canSelfRedact}
                    externalCounts={externalCounts}
                />
            </div>

            {/* Action bar - icon-only (see social_EventTile_actionBtn/social_LikeButton's own CSS):
                counts always show next to Reply's icon, Repost's icon (👍/🔁 reactions.md convention
                - see matrixReposters above), and Like's (via LikeButton's own count prop) when
                > 0. These are each button's own single source of truth for that number now -
                SocialReactionsRow filters both 👍 and 🔁 out of its own pills to avoid showing the
                same count twice. */}
            <div className="social_EventTile_actions" onClick={(e) => e.stopPropagation()}>
                <button
                    className="social_EventTile_actionBtn"
                    onClick={openReplyDialog}
                    aria-label="Reply"
                    title="Reply"
                >
                    <ReplyIcon />
                    {displayReplyCount > 0 && <span>{displayReplyCount}</span>}
                </button>

                <button
                    className={`social_EventTile_actionBtn${displayIsReposted ? " social_EventTile_actionBtn--reposted" : ""}`}
                    // Haven: keeps this button where it was on screen while the repost lands - see
                    // holdScrollPosition for every way a repost can otherwise move the Feed.
                    onClick={(e) => holdScrollPosition(e.currentTarget, handleBoost())}
                    aria-label={displayIsReposted ? "Reposted, click to undo" : "Repost"}
                    title={displayIsReposted ? "Reposted, click to undo" : "Repost"}
                    disabled={boostBusy}
                >
                    <RestartIcon />
                    {displayRepostReactionCount > 0 && <span>{displayRepostReactionCount}</span>}
                </button>

                <button
                    className="social_EventTile_actionBtn"
                    onClick={openRepostDialog}
                    aria-label="Quote post"
                    title="Quote post"
                >
                    <span style={{ fontSize: 18 }}>❝</span>
                    {/* Haven: quotes have no Matrix equivalent, so only the source network's count. */}
                    {quoteCount > 0 && <span>{quoteCount}</span>}
                </button>

                <LikeButton
                    isLiked={isLiked}
                    count={displayLikeCount}
                    onLike={handleLike}
                    disabled={likeBusy || !onLike}
                />

                {/* Any other emoji, as on Haven Android. Like Reply, a room the user isn't in
                    explains why it can't be done instead. */}
                <ReactButton
                    event={event}
                    onReact={handleReact}
                    canReact={room.getMyMembership() === KnownMembership.Join}
                    onBlocked={() => showActionRequiresFollowModal(client, room, event, "react to")}
                    disabled={!onLike}
                />
            </div>
        </article>
        </PipOriginContext.Provider>
    );
});

// Some bridges set "software.haven.remove_header": true on a repost/cross-posted-reply event to
// signal that its own body/formatted_body already opens with a preamble line describing the
// relation (e.g. "🔁 X boosted Y's post:", "⤵️ Reply to X's post:") — redundant once rendered next
// to Haven's own equivalent header (PostRelationHeaderLine's green "🔁 X reposted" line outside a
// repost card, or RepliedToProfileIndicator's own line above a cross-posted reply's real text).
// Strips that leading line - a single top-level <p>...</p> in formatted_body (since that's the
// shape every bridge producing this flag has actually sent) plus any immediately-following blank
// line/<br>, or the equivalent single text line plus blank line(s) in plain body - leaving only the
// real content (mentions, media, the post's own text) visible.
// body is left untouched only for a boost/retweet's own outer content specifically: there, per
// MSC4501, body is just a bare permalink fallback for non-HTML clients (see isBoost's own doc),
// never a mirror of formatted_body's text, so stripping it would break that fallback rather than
// remove a header. Detected generically (not by call site) via parsePermalink, since that's the same
// check isBoost itself uses to tell a boost's permalink-only body apart from real text.
// Backwards-compat only, per the latest MSC4501 revision: remove_header predates
// org.matrix.msc4501.social.body/formatted_body existing at all - a sender using either of those
// has no redundant header text in body/formatted_body left to strip in the first place, so the
// flag is never even considered once one is present (see hasPostBodyOverride below), regardless of
// what it's set to. Still honored for events that already carry it with neither new field, to keep
// working with content already out there - not meant to be relied on by anything sent from now on,
// and worth deleting outright later once nothing still needs it.
function stripHavenHeader<T extends Record<string, any> | undefined>(content: T): T {
    if (!content?.["software.haven.remove_header"]) return content;
    // Backwards compat only: remove_header predates org.matrix.msc4501.social.body/formatted_body
    // - a sender using those has no redundant header text left in stock body/formatted_body to
    // strip in the first place, and shouldn't need to set this flag at all going forward. Still
    // honored for older events that already have it set and nothing else, phased out later once
    // nothing in the wild still relies on it.
    if (hasPostBodyOverrideField(content)) return content;
    return stripLeadingHeaderLine(content);
}

/** The actual leading-line removal behind stripHavenHeader, without its remove_header gate - also
 *  used by repostContentMatches (see hasRelationPreamble's own doc for when). */
function stripLeadingHeaderLine<T extends Record<string, any> | undefined>(content: T): T {
    if (!content) return content;
    const stripped: Record<string, any> = { ...content };
    if (typeof stripped.formatted_body === "string") {
        stripped.formatted_body = stripped.formatted_body.replace(/^\s*<p>.*?<\/p>\s*(<br\s*\/?>\s*)*/is, "");
    }
    if (typeof stripped.body === "string" && !parsePermalink(stripped.body.trim())) {
        stripped.body = stripped.body.replace(/^[^\n]*\n(?:[ \t]*\n)*/, "");
    }
    return stripped as T;
}

// "⤵️ Reply to X's post:" / "🔁 X boosted Y's post:" - the relation preamble line a bridge writes
// into a post's own stock body (see stripHavenHeader's doc above).
const RELATION_PREAMBLE = /^(?:\u2935|\u{1F501})\uFE0F?\s.*:\s*$/u;

/** True when `content`'s stock body (and formatted_body, if it has one) opens with a bridge's
 *  relation preamble line, followed by more content. Used by repostContentMatches: the original
 *  post can carry that line in its stock fields (no MSC4501 override, no remove_header flag), while
 *  a bridge's repost of it embeds the content through org.matrix.msc4501.social.body/formatted_body
 *  with the line correctly left out - confirmed live as a genuine, unaltered repost of a bridged
 *  cross-posted reply being flagged as a possible forgery purely because of it. Deliberately this
 *  narrow (the exact preamble shape, on both fields) rather than "ignore any first paragraph", so a
 *  forged repost still can't quietly drop a real post's opening sentence. */
function hasRelationPreamble(content: { body?: string; formatted_body?: string } | undefined): boolean {
    const body = content?.body;
    if (typeof body !== "string") return false;
    const firstLine = body.match(/^([^\n]*)\n/)?.[1];
    if (!firstLine || !RELATION_PREAMBLE.test(firstLine.trim())) return false;
    const formatted = content?.formatted_body;
    if (typeof formatted !== "string") return true;
    const firstParagraph = formatted.match(/^\s*<p>(.*?)<\/p>/is)?.[1];
    return !!firstParagraph && RELATION_PREAMBLE.test(sanitizeHtmlText(firstParagraph).trim());
}

function extractFirstUrl(text: string): string | null {
    const matches = text.match(/https?:\/\/[^\s<>"',;!?)\]]+/g);
    if (!matches) return null;
    // Skip matrix.to permalinks — those are pills/navigation, not link-preview material.
    return matches.find((url) => {
        try {
            return new URL(url).hostname.toLowerCase() !== "matrix.to";
        } catch {
            return false;
        }
    }) ?? null;
}

function formatTimestamp(ts: number): string {
    const d = new Date(ts);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffMin = Math.floor(diffMs / 60_000);
    if (diffMin < 1) return "just now";
    if (diffMin < 60) return `${diffMin}m`;
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return `${diffH}h`;
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Full date/time, e.g. "Jul 8, 2026, 2:41 PM" - used both for the focused post/thread root's own
 *  always-on display (see SocialPostView's forceFullTimestamp) and as every timestamp's hover
 *  tooltip, focused/root or not. */
function formatFullTimestamp(ts: number): string {
    return new Date(ts).toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
}
