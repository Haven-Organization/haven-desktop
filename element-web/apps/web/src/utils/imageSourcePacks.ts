/*
 * MSC4459 (Image pack references) — attaches provenance metadata to an event containing a pack
 * image, so a recipient can trace it back to the pack (room + state_key) it came from and, e.g.,
 * offer to add that pack themselves.
 *
 * Unstable prefix only (com.beeper.msc4459.image_source_packs) - unlike MSC2545, this MSC has not
 * been merged/stabilized, so there is no stable name to prefer yet.
 */

import { JoinRule, type Room, type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { calculateRoomVia } from "./permalinks/Permalinks";
import { Type, type Part } from "../editor/parts";
import type EditorModel from "../editor/model";
import SettingsStore from "../settings/SettingsStore";
import { getParentSpacePacks, getRoomImagePacks } from "./ImagePacks";

export const IMAGE_SOURCE_PACKS_KEY = "com.beeper.msc4459.image_source_packs";

export interface ImageSourcePackRef {
    room_id: string;
    via?: string[];
    state_key: string;
    shortcode: string;
}

/** MSC4459: "To avoid leaking information about private packs, clients SHOULD only reference packs
 *  that are in a public or knockable room." Haven: "Ask to join or space members" (knock_restricted)
 *  lets anyone ask to join, so it counts as knockable too, as it does in Haven Android. */
function isReferenceableRoom(room: Room): boolean {
    const joinRule = room.getJoinRule();
    return joinRule === JoinRule.Public || joinRule === JoinRule.Knock || joinRule === JoinRule.KnockRestricted;
}

/** Builds the `{ [mxcUrl]: ImageSourcePackRef }` map MSC4459 defines - an empty object when the
 *  source room isn't public/knockable, per the MSC's own privacy guidance, or when the user has
 *  turned off "Haven.sendImagePackReferences" (off by default - see the Emoji & Stickers user
 *  settings tab), so callers can just merge it into their content unconditionally without their
 *  own extra check. This is the single choke point every sending call site goes through
 *  (buildImageSourcePacksFromModel included), so the setting only needs to be checked here, not at
 *  each call site - the receiving side (getImageSourcePackRefs/FindPackDialog) is untouched by it. */
export function buildImageSourcePacks(
    mxcUrl: string,
    room: Room,
    stateKey: string,
    shortcode: string,
    targetRoomId: string,
): Record<string, ImageSourcePackRef> {
    if (!SettingsStore.getValue("Haven.sendImagePackReferences")) return {};
    // Haven: not in the pack's own room, where everyone has the pack already (the reference is for
    // finding a pack you don't have; forwarding adds it when an event leaves the room, see
    // imageSourcePacksForForward).
    if (room.roomId === targetRoomId) return {};
    if (!isReferenceableRoom(room)) return {};
    return {
        [mxcUrl]: {
            room_id: room.roomId,
            via: calculateRoomVia(room),
            state_key: stateKey,
            shortcode,
        },
    };
}

/** Walks a composer model for every CustomEmojiPart (an inline custom emoji typed/picked into a
 *  text message - see editor/parts.ts's own CustomEmojiPart) and builds the combined MSC4459
 *  `image_source_packs` map for all of them at once, so a plain text message carries the same
 *  provenance a sticker send already does. A part's own roomId (the pack's actual source room,
 *  which may not be the room the message is being sent into - a favorited pack can live anywhere)
 *  is resolved fresh against the client rather than trusted blindly, since the part only carries
 *  the room's ID, not a live Room reference. */
export function buildImageSourcePacksFromModel(
    model: EditorModel,
    client: MatrixClient,
    targetRoomId: string,
): Record<string, ImageSourcePackRef> {
    const result: Record<string, ImageSourcePackRef> = {};
    for (const part of model.parts as Part[]) {
        if (part.type !== Type.CustomEmoji) continue;
        const sourceRoom = client.getRoom(part.roomId);
        if (!sourceRoom) continue;
        const shortcode = part.text.replace(/^:|:$/g, "");
        Object.assign(result, buildImageSourcePacks(part.mxcUrl, sourceRoom, part.stateKey, shortcode, targetRoomId));
    }
    return result;
}

/** The receiving side of MSC4459 - every pack reference an event carries (a sticker/text message
 *  has its own IMAGE_SOURCE_PACKS_KEY field on its top-level content, a custom emoji reaction has
 *  it on the reaction event's own content), regardless of which particular image within the event
 *  each ref is actually for. Used to offer "find this pack" wherever such a reference exists - see
 *  components/views/dialogs/FindPackDialog.tsx. */
export function getImageSourcePackRefs(mxEvent: MatrixEvent): ImageSourcePackRef[] {
    const content = mxEvent.getContent();
    const map = content[IMAGE_SOURCE_PACKS_KEY];
    if (!map || typeof map !== "object") return [];
    return Object.values(map as Record<string, ImageSourcePackRef>);
}

/** A pack an event's images came from, and which of them did. */
export interface ImageSourcePackGroup {
    ref: ImageSourcePackRef;
    images: { mxcUrl: string; shortcode: string }[];
}

/** A reference as an event gave it, or undefined if it isn't one: anyone can send anything. */
function parsePackRef(value: unknown): ImageSourcePackRef | undefined {
    if (!value || typeof value !== "object") return undefined;
    const { room_id: roomId, state_key: stateKey, shortcode, via } = value as Record<string, unknown>;
    if (typeof roomId !== "string" || !roomId || typeof stateKey !== "string") return undefined;
    return {
        room_id: roomId,
        state_key: stateKey,
        shortcode: typeof shortcode === "string" ? shortcode : "",
        ...(Array.isArray(via) ? { via: via.filter((server) => typeof server === "string") } : {}),
    };
}

/**
 * Haven: an event's MSC4459 references by pack, in the order the packs' images appear in it, for
 * FindPackDialog. With `onlyMxcUrl`, just the pack that image came from (an emoji that was
 * right-clicked), or nothing if the event doesn't say.
 */
export function getImageSourcePackGroups(mxEvent: MatrixEvent, onlyMxcUrl?: string): ImageSourcePackGroup[] {
    const content = mxEvent.getContent();
    const map = content[IMAGE_SOURCE_PACKS_KEY];
    if (!map || typeof map !== "object") return [];
    const refs = new Map(Object.entries(map as Record<string, unknown>));
    const mxcs = onlyMxcUrl
        ? [onlyMxcUrl]
        : // The map's own order means nothing: servers may sort it.
          new Set([...packImagesIn(mxEvent.getType(), content).filter((mxc) => refs.has(mxc)), ...refs.keys()]);

    const groups = new Map<string, ImageSourcePackGroup>();
    for (const mxcUrl of mxcs) {
        const ref = parsePackRef(refs.get(mxcUrl));
        if (!ref) continue;
        const key = JSON.stringify([ref.room_id, ref.state_key]);
        const group = groups.get(key) ?? { ref, images: [] };
        group.images.push({ mxcUrl, shortcode: ref.shortcode });
        groups.set(key, group);
    }
    return [...groups.values()];
}

/** The pack images in an event's content: a sticker's image and the custom emoji in its HTML. */
function packImagesIn(type: string, content: Record<string, unknown>): string[] {
    const mxcs = new Set<string>();
    if (type === "m.sticker" && typeof content.url === "string" && content.url.startsWith("mxc://")) {
        mxcs.add(content.url);
    }
    if (typeof content.formatted_body === "string") {
        for (const [tag] of content.formatted_body.matchAll(/<img\b[^>]*>/gi)) {
            if (!/\bdata-mx-emoticon\b/i.test(tag)) continue;
            const src = /\bsrc\s*=\s*["'](mxc:\/\/[^"']+)["']/i.exec(tag)?.[1];
            if (src) mxcs.add(src);
        }
    }
    return [...mxcs];
}

/**
 * Haven: the MSC4459 references for an event being forwarded from one room to another. Sending
 * leaves them out in a pack's own room (see buildImageSourcePacks), so an event forwarded out of
 * that room gets them here, from the packs of the room it came from (its own and its spaces').
 * References the event already has are kept, except one to the room it's forwarded to.
 */
export function imageSourcePacksForForward(
    type: string,
    content: Record<string, unknown>,
    fromRoom: Room | null | undefined,
    toRoomId: string,
    client: MatrixClient,
): Record<string, ImageSourcePackRef> {
    const existing = (content[IMAGE_SOURCE_PACKS_KEY] ?? {}) as Record<string, ImageSourcePackRef>;
    const packs = fromRoom
        ? [...getRoomImagePacks(fromRoom), ...getParentSpacePacks(fromRoom).map(({ pack }) => pack)]
        : [];
    const result: Record<string, ImageSourcePackRef> = {};
    for (const mxc of packImagesIn(type, content)) {
        const ref = existing[mxc];
        if (ref) {
            if (ref.room_id !== toRoomId) result[mxc] = ref;
            continue;
        }
        for (const pack of packs) {
            const entry = Object.entries(pack.content.images).find(([, image]) => image.url === mxc);
            const packRoom = entry ? client.getRoom(pack.roomId) : null;
            if (!entry || !packRoom) continue;
            Object.assign(result, buildImageSourcePacks(mxc, packRoom, pack.stateKey, entry[0], toRoomId));
            break;
        }
    }
    return result;
}

/** `content` with its MSC4459 references made right for forwarding it to `toRoomId`. */
export function withImageSourcePacksForForward<T extends object>(
    type: string,
    content: T,
    fromRoom: Room | null | undefined,
    toRoomId: string,
    client: MatrixClient,
): T {
    const refs = imageSourcePacksForForward(type, content as Record<string, unknown>, fromRoom, toRoomId, client);
    const { [IMAGE_SOURCE_PACKS_KEY]: _old, ...rest } = content as Record<string, unknown>;
    return (Object.keys(refs).length ? { ...rest, [IMAGE_SOURCE_PACKS_KEY]: refs } : rest) as T;
}
