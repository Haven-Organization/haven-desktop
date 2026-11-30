/*
 * Haven apps framework - fetching the file of a game app (gameApps.ts) from wherever it is.
 *
 * Files are kept in the device cache (gameFileCache.ts). A game whose file is encrypted is kept
 * there decrypted: the key is in its message, and that way the game still plays on this device
 * once the message is gone or the user has left the room.
 */

import { KnownMembership, type MatrixClient, MatrixError, MatrixEvent } from "matrix-js-sdk/src/matrix";
import { type MediaEventContent } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";

import { MediaEventHelper } from "../../../../element-web/apps/web/src/utils/MediaEventHelper";
import { readWebxdcArchive, type WebxdcArchive } from "../../../../element-web/apps/web/src/utils/webxdc";
import { isGameFile, readFlashArchive } from "../../../../element-web/apps/web/src/utils/flash";
import { type GameAppEntry } from "./gameApps";
import { cachedGameFile, getCachedGameFile } from "./gameFileCache";

export type GameProblem =
    /** Its message was deleted, or is no longer a game. */
    | "deleted"
    /** The server didn't give us its message. */
    | "missing"
    /** The user isn't in the room its message is in. */
    | "left"
    /** It couldn't be downloaded: it may work later. */
    | "download";

/** A game's file can't be had. */
export class GameUnavailableError extends Error {
    public constructor(public readonly problem: GameProblem) {
        super(`The game's file is unavailable: ${problem}`);
    }
}

export function isInRoom(client: MatrixClient, roomId: string): boolean {
    return client.getRoom(roomId)?.getMyMembership() === KnownMembership.Join;
}

/** Whether the server says the message doesn't exist, or isn't one the user may see. */
export function isMissingEventError(e: unknown): boolean {
    return (
        e instanceof MatrixError &&
        (e.errcode === "M_NOT_FOUND" || e.errcode === "M_FORBIDDEN" || e.httpStatus === 404 || e.httpStatus === 403)
    );
}

/**
 * A game's message, from the room's loaded timeline or else the server, decrypted. Null when the
 * server says it doesn't have it for the user. Any other failure (no connection yet, a server
 * error) throws, since the message may well be there: try again later.
 */
export async function fetchGameEvent(
    client: MatrixClient,
    roomId: string,
    eventId: string,
): Promise<MatrixEvent | null> {
    let event = client.getRoom(roomId)?.findEventById(eventId) ?? null;
    if (!event) {
        try {
            event = client.getEventMapper()(await client.fetchRoomEvent(roomId, eventId));
        } catch (e) {
            logger.warn("Couldn't fetch a game app's message", e);
            if (isMissingEventError(e)) return null;
            throw e;
        }
    }
    await client.decryptEventIfNeeded(event);
    return event;
}

/** Whether the message still holds a game: it's been neither deleted nor edited into something else. */
export function isGameEvent(event: MatrixEvent): boolean {
    return !event.isRedacted() && isGameFile(event.getContent());
}

/** The message a game's file comes from. Throws GameUnavailableError when it can't be had. */
export async function requireGameEvent(client: MatrixClient, roomId: string, eventId: string): Promise<MatrixEvent> {
    if (!isInRoom(client, roomId)) throw new GameUnavailableError("left");
    let event: MatrixEvent | null;
    try {
        event = await fetchGameEvent(client, roomId, eventId);
    } catch {
        throw new GameUnavailableError("download");
    }
    if (!event) throw new GameUnavailableError("missing");
    if (!isGameEvent(event)) throw new GameUnavailableError("deleted");
    return event;
}

/** The content of a message with the game's file, as sent when the user shares the game in a room. */
export function gameFileContent(entry: GameAppEntry, url: string): MediaEventContent {
    const fileName = entry.fileName ?? `${entry.name}${entry.flash ? ".swf" : ".xdc"}`;
    return {
        msgtype: "m.file",
        body: fileName,
        filename: fileName,
        url,
        info: {
            mimetype: entry.mimetype ?? (entry.flash ? "application/x-shockwave-flash" : "application/x-webxdc"),
            size: entry.size,
        },
    } as MediaEventContent;
}

/** A stand-in for the message of a game that isn't played from one: it only names the game's file. */
export function standInEvent(client: MatrixClient, entry: GameAppEntry): MatrixEvent {
    const url = entry.source.kind === "mxc" ? entry.source.url : "mxc://software.haven/app";
    return new MatrixEvent({
        type: "m.room.message",
        sender: client.getSafeUserId(),
        event_id: `~haven-app:${entry.id}`,
        content: gameFileContent(entry, url),
    });
}

async function fetchFrom(event: MatrixEvent, appId: string): Promise<Blob> {
    const helper = new MediaEventHelper(event);
    try {
        return await getCachedGameFile(event, appId, () => helper.sourceBlob.value);
    } finally {
        helper.destroy();
    }
}

/** A game's file. Throws GameUnavailableError when it can't be had. */
export async function loadGameFile(client: MatrixClient, entry: GameAppEntry): Promise<Blob> {
    const { source } = entry;
    try {
        switch (source.kind) {
            case "mxc":
                return await fetchFrom(standInEvent(client, entry), entry.id);
            case "web":
                return await cachedWebFile(source.url);
            case "event":
                return await cachedGameFile(`event:${source.roomId}/${source.eventId}`, entry.id, async () => {
                    const event = await requireGameEvent(client, source.roomId, source.eventId);
                    const helper = new MediaEventHelper(event);
                    try {
                        return await helper.sourceBlob.value;
                    } finally {
                        helper.destroy();
                    }
                });
        }
    } catch (e) {
        if (e instanceof GameUnavailableError) throw e;
        logger.warn("Couldn't download a game app's game", e);
        throw new GameUnavailableError("download");
    }
}

/** A file served with Haven or from the web: the browser's own cache keeps it, as the server says. */
async function cachedWebFile(url: string): Promise<Blob> {
    const response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
    if (!response.ok) throw new Error(`The game's file couldn't be downloaded (${response.status})`);
    return response.blob();
}

/** Opens a game's file. */
export function readGameFile(entry: GameAppEntry, file: Blob): Promise<WebxdcArchive> {
    return entry.flash ? readFlashArchive(file, entry.name) : readWebxdcArchive(file);
}
