/*
 * Haven apps framework - games added to the user's apps
 *
 * A webxdc or Flash game shared as a file in a room can be added to the user's apps, from the
 * "Add to Apps" button on its card. The app is the game itself, not the message it was found in: a
 * game is known by a hash of its file (save_key), and the file is fetched from its mxc:// URI. Its
 * save is in the user's account, and its moves are wherever the user keeps them (appSettings.ts),
 * so it doesn't need the room. A game from an encrypted room is the exception: the key to its file
 * is in its message, so that's where it's fetched from, unless the user uploaded a decrypted copy.
 *
 * The list is in account data, with each game's name and a small copy of its icon, so the space bar
 * can show it without downloading the game. Games the host bundles (bundledApps.ts) aren't in it.
 *
 * Before this, an app was a link to the game's message (OLD_GAME_APPS_EVENT_TYPE). Until the list is
 * first changed it's made from those links, which keep their ids (so their pins stay) and their
 * moves where they are, with the message.
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { WEBXDC_ACCOUNT_SAVE, type WebxdcSaveLocation } from "../../../../element-web/apps/web/src/utils/webxdc";
import { type WebxdcMovesLocation } from "../../../../element-web/apps/web/src/utils/webxdcMovesLocation";
import { setAppPinned } from "../pinnedApps";
import { changeAccountData, readAccountData, useAccountData } from "../accountData";
import { clearAppSettings, getAppSettings } from "../appSettings";
import { getBundledGames } from "../bundledApps";
import { forgetGameApps } from "./gameFileCache";

export const GAME_APPS_EVENT_TYPE = "software.haven.apps.games";
export const OLD_GAME_APPS_EVENT_TYPE = "software.haven.game_apps";

/** Where a game's file is fetched from. */
export type GameSource =
    /** A file anyone can fetch. */
    | { kind: "mxc"; url: string }
    /** The message the game was shared in: the only place with the key of an encrypted file. */
    | { kind: "event"; roomId: string; eventId: string }
    /** A file served with Haven, or from elsewhere on the web: only for games the host bundles. */
    | { kind: "web"; url: string };

export interface GameAppEntry {
    /** The app's id: what it's pinned under. */
    id: string;
    name: string;
    source: GameSource;
    /** A hash of the game's file, which says what game it is. Not known yet for a game from an old link. */
    saveKey?: string;
    /** A small copy of the game's own icon, as a data: URL (or the host's, for a bundled game). */
    icon?: string;
    /** A Flash game (.swf) rather than a webxdc one. */
    flash?: boolean;
    /** The file's name and type, for the message when the user shares the game in a room. */
    fileName?: string;
    mimetype?: string;
    size?: number;
    /** The message the game was added from: offered as a place to keep its moves. */
    origin?: { roomId: string; eventId: string; roomName?: string };
    /** Bundled by the host, not added by the user. */
    bundled?: boolean;
    /** Whether the game keeps moves at all, as far as its files say. Not known until it's been opened. */
    usesMoves?: boolean;
    /** Where its moves are when the user hasn't chosen. */
    defaultMoves: WebxdcMovesLocation;
}

const str = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);
const isIcon = (value: unknown): value is string => typeof value === "string" && value.startsWith("data:image/");

function sourceFrom(value: unknown): GameSource | undefined {
    if (!value || typeof value !== "object") return undefined;
    const { mxc, room_id: roomId, event_id: eventId } = value as Record<string, unknown>;
    if (typeof mxc === "string" && mxc.startsWith("mxc://")) return { kind: "mxc", url: mxc };
    if (typeof roomId === "string" && typeof eventId === "string") return { kind: "event", roomId, eventId };
    return undefined;
}

function entryFrom(value: unknown): GameAppEntry | undefined {
    if (!value || typeof value !== "object") return undefined;
    const e = value as Record<string, unknown>;
    const id = str(e.id);
    const name = str(e.name);
    const source = sourceFrom(e.source);
    if (!id || !name || !source) return undefined;
    const origin = e.origin as Record<string, unknown> | undefined;
    const roomId = str(origin?.room_id);
    const eventId = str(origin?.event_id);
    return {
        id,
        name,
        source,
        saveKey: str(e.save_key),
        icon: isIcon(e.icon) ? e.icon : undefined,
        flash: e.flash === true || undefined,
        fileName: str(e.filename),
        mimetype: str(e.mimetype),
        usesMoves: typeof e.uses_moves === "boolean" ? e.uses_moves : undefined,
        size: typeof e.size === "number" ? e.size : undefined,
        origin: roomId && eventId ? { roomId, eventId, roomName: str(origin?.room_name) } : undefined,
        // A game from an old link was played in its message's room, and still is.
        defaultMoves:
            e.moves_with_origin === true && roomId && eventId ? { kind: "room", roomId, eventId } : { kind: "account" },
    };
}

/** The entry as it's stored. */
function stored(entry: GameAppEntry): Record<string, unknown> {
    const { source, origin } = entry;
    return {
        id: entry.id,
        name: entry.name,
        source: source.kind === "event" ? { room_id: source.roomId, event_id: source.eventId } : { mxc: source.url },
        save_key: entry.saveKey,
        icon: entry.icon,
        flash: entry.flash,
        filename: entry.fileName,
        mimetype: entry.mimetype,
        size: entry.size,
        uses_moves: entry.usesMoves,
        origin: origin && { room_id: origin.roomId, event_id: origin.eventId, room_name: origin.roomName },
        moves_with_origin: entry.defaultMoves.kind === "room" || undefined,
    };
}

/** An old link, as it's stored now. */
function migrated(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== "object") return undefined;
    const e = value as Record<string, unknown>;
    if (typeof e.room_id !== "string" || typeof e.event_id !== "string") return undefined;
    const { room_id, event_id } = e;
    return {
        id: `game:${room_id}/${event_id}`,
        name: e.name,
        source: { room_id, event_id },
        icon: e.icon,
        flash: e.flash,
        origin: { room_id, event_id, room_name: e.room_name },
        moves_with_origin: true,
    };
}

/** The stored list: as it is, or made from the old links when there's none yet. */
function storedGames(client: MatrixClient, content: Record<string, unknown> | undefined): unknown[] {
    if (Array.isArray(content?.games)) return content.games;
    const old = readAccountData(client, OLD_GAME_APPS_EVENT_TYPE)?.games;
    return Array.isArray(old) ? old.map(migrated).filter(Boolean) : [];
}

/** The id a game is added under. */
export function newGameAppId(saveKey: string): string {
    return `game:${saveKey}`;
}

/** The dispatcher action that opens a game app (and its MatrixChat page_type while open). */
export function gameAppHomeAction(appId: string): string {
    return `haven_view_game_app:${appId}`;
}

/** The games the user added, in the order they added them. */
export function getGameAppEntries(client: MatrixClient): GameAppEntry[] {
    return storedGames(client, readAccountData(client, GAME_APPS_EVENT_TYPE))
        .map(entryFrom)
        .filter((entry): entry is GameAppEntry => !!entry);
}

/** The game app with this id, added or bundled, if it is one. */
export function findGameApp(client: MatrixClient, appId: string): GameAppEntry | undefined {
    return getGameAppEntries(client).find((e) => e.id === appId) ?? getBundledGames().find((e) => e.id === appId);
}

/** The game apps, added or bundled, that are the game with this save key. */
export function findGameApps(client: MatrixClient, saveKey: string): GameAppEntry[] {
    return [...getBundledGames(), ...getGameAppEntries(client)].filter((e) => gameSaveKey(client, e) === saveKey);
}

/** What a game's save and moves are kept under, when it's known. */
export function gameSaveKey(client: MatrixClient, entry: GameAppEntry): string | undefined {
    return entry.saveKey ?? getAppSettings(client, entry.id).saveKey;
}

/** Where a game keeps its moves. */
export function gameMoves(client: MatrixClient, entry: GameAppEntry): WebxdcMovesLocation {
    // Flash games have no moves.
    if (entry.flash) return { kind: "none" };
    const { moves, usesMoves } = getAppSettings(client, entry.id);
    if (moves) return moves;
    return (entry.usesMoves ?? usesMoves) === false ? { kind: "none" } : entry.defaultMoves;
}

/** Where a game's save is kept. */
export function gameSaves(client: MatrixClient, entry: GameAppEntry): WebxdcSaveLocation {
    return getAppSettings(client, entry.id).saves ?? WEBXDC_ACCOUNT_SAVE;
}

/** The user's app for a game in a message, if there is one. */
export function findGameAppFor(
    entries: GameAppEntry[],
    game: { roomId: string; eventId: string; mxc?: string; saveKey?: string },
): GameAppEntry | undefined {
    return entries.find(
        (e) =>
            (!!game.saveKey && e.saveKey === game.saveKey) ||
            (e.source.kind === "mxc" && e.source.url === game.mxc) ||
            (e.source.kind === "event" && e.source.roomId === game.roomId && e.source.eventId === game.eventId) ||
            (e.origin?.roomId === game.roomId && e.origin.eventId === game.eventId),
    );
}

const hasId = (value: unknown, id: string): boolean => (value as { id?: unknown } | null)?.id === id;

function changeGames(client: MatrixClient, change: (games: unknown[]) => unknown[]): Promise<void> {
    return changeAccountData(client, GAME_APPS_EVENT_TYPE, (content) => {
        const games = storedGames(client, content);
        const next = change(games);
        return next === games ? undefined : { ...content, games: next };
    });
}

/** Adds the game to the user's apps and pins it to the space bar. */
export async function addGameApp(client: MatrixClient, entry: GameAppEntry): Promise<void> {
    await changeGames(client, (games) => [...games.filter((g) => !hasId(g, entry.id)), stored(entry)]);
    await setAppPinned(client, entry.id, true);
}

/** Updates what's stored for a game, such as its icon once the game has been read. */
export function updateGameApp(
    client: MatrixClient,
    appId: string,
    change: Partial<Omit<GameAppEntry, "id" | "bundled" | "defaultMoves">>,
): Promise<void> {
    return changeGames(client, (games) => {
        const at = games.findIndex((g) => hasId(g, appId));
        const entry = at >= 0 ? entryFrom(games[at]) : undefined;
        if (!entry) return games;
        const next = [...games];
        // Keeps any fields a newer version of Haven added.
        next[at] = { ...(games[at] as object), ...stored({ ...entry, ...change }) };
        return next;
    });
}

/** The game app whose page is open, if any (set by GameAppView). */
let openGameAppId: string | null = null;

export function noteGameAppOpen(appId: string | null): void {
    openGameAppId = appId;
}

/** Removes the game from the user's apps, and its space bar pin. */
export async function removeGameApp(client: MatrixClient, appId: string): Promise<void> {
    // Leave its page first: once it's gone from the list, nothing renders that page.
    if (appId === openGameAppId) defaultDispatcher.dispatch({ action: Action.ViewHomePage }, true);
    await changeGames(client, (games) =>
        games.some((g) => hasId(g, appId)) ? games.filter((g) => !hasId(g, appId)) : games,
    );
    await setAppPinned(client, appId, false);
    await clearAppSettings(client, [appId]);
    // Its file goes from the device cache too, unless another of the user's games uses it.
    await forgetGameApps([appId]).catch((e) => logger.warn("Couldn't uncache a game", e));
}

/** Whether the user's list of games has been synced at all. */
export function gameAppsSynced(client: MatrixClient): boolean {
    return [GAME_APPS_EVENT_TYPE, OLD_GAME_APPS_EVENT_TYPE].some((type) => !!readAccountData(client, type));
}

const TYPES = [GAME_APPS_EVENT_TYPE, OLD_GAME_APPS_EVENT_TYPE];

/** Live list of the games the user added, kept in sync with account data across devices. */
export function useGameAppEntries(client: MatrixClient): GameAppEntry[] {
    return useAccountData(client, TYPES, getGameAppEntries);
}
