/*
 * Haven apps framework - moving a game app's moves from one place to another: the user's account, a
 * room (with the game's message there), or nowhere. See appSettings.ts for where the choice is kept.
 *
 * A room's moves are permanent events, other players' among them, so they can't be overwritten. In
 * their place a fresh copy of the game is posted, with the moves copied to it, and the old one stays
 * as it was. A game's file is never uploaded again for that, as long as it has an mxc:// URI.
 */

import {
    Direction,
    EventType,
    KnownMembership,
    type MatrixClient,
    RelationType,
    type Room,
} from "matrix-js-sdk/src/matrix";
import { type MediaEventContent, type RoomMessageEventContent } from "matrix-js-sdk/src/types";

import { WEBXDC_UPDATE_EVENT_TYPE } from "../../../../element-web/apps/web/src/utils/webxdc";
import { type WebxdcMovesLocation } from "../../../../element-web/apps/web/src/utils/webxdcMovesLocation";
import { readAccountMoves, replaceAccountMoves } from "../../../../element-web/apps/web/src/utils/WebxdcAccountUpdates";
import { type KeptUpdate, WebxdcUpdates } from "../../../../element-web/apps/web/src/utils/WebxdcUpdates";
import { setAppSettings } from "../appSettings";
import { maySenderSend } from "../multiAccount/sendAs";
import { type GameAppEntry } from "./gameApps";
import { gameFileContent, loadGameFile, requireGameEvent } from "./gameSource";

type RoomMoves = Extract<WebxdcMovesLocation, { kind: "room" }>;

const PAGE = 100;
const MAX_PAGES = 50;

/** The moves in a room, oldest first, as they're kept. At most `limit`, the latest. */
async function readRoomMoves(
    client: MatrixClient,
    { roomId, eventId }: RoomMoves,
    limit = Infinity,
): Promise<KeptUpdate[]> {
    const moves: KeptUpdate[] = [];
    let from: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
        const result = await client.relations(roomId, eventId, RelationType.Reference, WEBXDC_UPDATE_EVENT_TYPE, {
            dir: Direction.Backward,
            limit: Math.min(PAGE, limit),
            from,
        });
        for (const event of result.events) {
            await client.decryptEventIfNeeded(event);
            if (event.isRedacted()) continue;
            const { update, updates } = event.getContent();
            const list = (Array.isArray(updates) ? updates : [update]).filter((u) => !!u && typeof u === "object");
            moves.push(...(list as KeptUpdate[]).reverse());
        }
        from = result.nextBatch ?? undefined;
        if (!from || moves.length >= limit) break;
    }
    return moves.reverse();
}

/** The moves at a place, oldest first. Throws when a room's can't be read. */
export async function readMoves(
    client: MatrixClient,
    location: WebxdcMovesLocation,
    saveKey: string,
): Promise<KeptUpdate[]> {
    switch (location.kind) {
        case "room":
            return readRoomMoves(client, location);
        case "account":
            return readAccountMoves(client, saveKey);
        case "none":
            return [];
    }
}

/** Whether there are any moves at a place. */
export async function hasMoves(client: MatrixClient, location: WebxdcMovesLocation, saveKey: string): Promise<boolean> {
    if (location.kind === "room") return (await readRoomMoves(client, location, 1)).length > 0;
    return (await readMoves(client, location, saveKey)).length > 0;
}

/** Rooms the user can keep a game's moves in: ones they may send to. */
export function roomsForMoves(client: MatrixClient): Room[] {
    return client
        .getVisibleRooms()
        .filter(
            (room) =>
                room.getMyMembership() === KnownMembership.Join && !room.isSpaceRoom() && maySenderSend(client, room),
        );
}

/** The game's latest message in a room, among those loaded here, if it's been shared there. */
export function findGameInRoom(room: Room, entry: GameAppEntry): RoomMoves | undefined {
    const { source, origin } = entry;
    const events = room.getLiveTimeline().getEvents();
    for (let i = events.length - 1; i >= 0; i--) {
        const event = events[i];
        if (event.isRedacted() || event.status || event.getType() !== "m.room.message") continue;
        const { url, file } = event.getContent();
        const isSame =
            (source.kind === "mxc" && url === source.url) ||
            (source.kind === "event" && event.getId() === source.eventId) ||
            (origin?.roomId === room.roomId && event.getId() === origin.eventId);
        if (isSame && (url || file)) return { kind: "room", roomId: room.roomId, eventId: event.getId()! };
    }
    if (origin?.roomId === room.roomId && !room.findEventById(origin.eventId)?.isRedacted()) {
        return { kind: "room", roomId: room.roomId, eventId: origin.eventId };
    }
    return undefined;
}

/** Whether posting the game in the room would put the key to its encrypted file where anyone there can read it. */
export function wouldExposeKey(client: MatrixClient, room: Room, entry: GameAppEntry): boolean {
    return entry.source.kind === "event" && !room.hasEncryptionStateEvent();
}

/** The game's file as a message's content, uploading it only if it isn't anywhere a message can point at. */
async function fileContentToPost(client: MatrixClient, entry: GameAppEntry): Promise<MediaEventContent> {
    const { source } = entry;
    if (source.kind === "mxc") return gameFileContent(entry, source.url);
    if (source.kind === "event") {
        const {
            "m.relates_to": _relation,
            "m.mentions": _mentions,
            "m.new_content": _edit,
            ...content
        } = (await requireGameEvent(client, source.roomId, source.eventId)).getContent();
        return content as MediaEventContent;
    }
    const file = await loadGameFile(client, entry);
    const mimetype = entry.flash ? "application/x-shockwave-flash" : "application/x-webxdc";
    const { content_uri: url } = await client.uploadContent(new Blob([file], { type: mimetype }), {
        name: entry.fileName,
        type: mimetype,
    });
    return gameFileContent({ ...entry, size: file.size }, url);
}

/** Posts the game in a room. */
export async function postGame(client: MatrixClient, room: Room, entry: GameAppEntry): Promise<RoomMoves> {
    const content = await fileContentToPost(client, entry);
    const { event_id: eventId } = await client.sendEvent(room.roomId, EventType.RoomMessage, {
        ...content,
        "m.mentions": {},
    } as RoomMessageEventContent);
    return { kind: "room", roomId: room.roomId, eventId };
}

/** Puts moves at a place that has none, or (in the account) in place of those there. */
export async function writeMoves(
    client: MatrixClient,
    location: WebxdcMovesLocation,
    saveKey: string,
    moves: KeptUpdate[],
    name: string,
): Promise<void> {
    if (location.kind === "account") {
        await replaceAccountMoves(client, saveKey, moves, name);
    } else if (location.kind === "room") {
        const log = new WebxdcUpdates(client, location.roomId, location.eventId);
        // Queued together: they go out as many to an event as fit, in order.
        await Promise.all(moves.map((move) => log.sendKept(move)));
    }
}

export function setGameMoves(client: MatrixClient, appId: string, moves: WebxdcMovesLocation): Promise<void> {
    // Choosing again is also having it say so again when a move isn't kept.
    return setAppSettings(client, appId, { moves, warnUnkept: undefined });
}

export function sameMoves(a: WebxdcMovesLocation, b: WebxdcMovesLocation): boolean {
    if (a.kind !== b.kind) return false;
    if (a.kind === "room" && b.kind === "room") return a.roomId === b.roomId && a.eventId === b.eventId;
    return true;
}
