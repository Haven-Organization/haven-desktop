/*
 * Haven apps framework - what games keep in the user's account data (their saves, and moves when
 * they're kept there) and in their account data for rooms (saves), for Settings > Apps, resetting a
 * game, and removing one.
 *
 * Account data can be emptied but not deleted, so emptied entries are still there; they're counted
 * as nothing.
 */

import { type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";

import {
    clearWebxdcSave,
    loadWebxdcSave,
    WEBXDC_ACCOUNT_SAVE,
    type WebxdcSaveLocation,
    webxdcSaveSlot,
    WEBXDC_MOVES_TYPE_PREFIX,
    WEBXDC_SAVE_TYPE_PREFIX,
} from "../../../../element-web/apps/web/src/utils/webxdc";
import { replaceAccountMoves } from "../../../../element-web/apps/web/src/utils/WebxdcAccountUpdates";
import { getBundledGames } from "../bundledApps";
import { gameSaveKey, getGameAppEntries } from "./gameApps";

export interface StoredGame {
    saveKey: string;
    /** Where this is kept. The same game has one of these for each place. */
    location: WebxdcSaveLocation;
    name?: string;
    icon?: string;
    /** Bytes of account data its save takes. */
    saveBytes: number;
    /** Its save was too big for account data, and is in a file. */
    saveInFile: boolean;
    /** Bytes of account data its moves take. */
    movesBytes: number;
    moveCount: number;
}

const bytesOf = (content: unknown): number => new TextEncoder().encode(JSON.stringify(content)).length;

/** Every account data event the client has. */
function allAccountData(client: MatrixClient): Iterable<[string, MatrixEvent]> {
    // The SDK's stores keep it in a map, with no way to list it.
    const { accountData } = client.store as unknown as { accountData?: Map<string, MatrixEvent> };
    return accountData instanceof Map ? accountData.entries() : [];
}

/** Everything games keep, by game and place, the ones taking most first. */
export function listStoredGames(client: MatrixClient): StoredGame[] {
    const games = new Map<string, StoredGame>();
    const gameFor = (saveKey: string, location: WebxdcSaveLocation, name: unknown): StoredGame => {
        const slot = webxdcSaveSlot(saveKey, location);
        let game = games.get(slot);
        if (!game) {
            game = { saveKey, location, saveBytes: 0, saveInFile: false, movesBytes: 0, moveCount: 0 };
            games.set(slot, game);
        }
        game.name ??= typeof name === "string" ? name : undefined;
        return game;
    };
    const take = (location: WebxdcSaveLocation, type: string, event: MatrixEvent): void => {
        const content = event.getContent();
        if (type.startsWith(WEBXDC_SAVE_TYPE_PREFIX)) {
            const hasData = !!content.data && Object.keys(content.data).length > 0;
            if (!hasData && typeof content.url !== "string") return;
            const game = gameFor(type.slice(WEBXDC_SAVE_TYPE_PREFIX.length), location, content.name);
            game.saveBytes = bytesOf(content);
            game.saveInFile = !hasData;
        } else if (location.kind === "account" && type.startsWith(WEBXDC_MOVES_TYPE_PREFIX)) {
            if (!Array.isArray(content.moves) || !content.moves.length) return;
            const game = gameFor(type.slice(WEBXDC_MOVES_TYPE_PREFIX.length), location, content.name);
            game.movesBytes = bytesOf(content);
            game.moveCount = content.moves.length;
        }
    };
    for (const [type, event] of allAccountData(client)) take(WEBXDC_ACCOUNT_SAVE, type, event);
    for (const room of client.getRooms()) {
        for (const [type, event] of room.accountData) take({ kind: "room", roomId: room.roomId }, type, event);
    }
    const apps = new Map(
        [...getGameAppEntries(client), ...getBundledGames()].map((entry) => [gameSaveKey(client, entry), entry]),
    );
    for (const game of games.values()) {
        const app = apps.get(game.saveKey);
        if (!app) continue;
        game.name = app.name;
        game.icon = app.icon;
    }
    return [...games.values()].sort((a, b) => b.saveBytes + b.movesBytes - (a.saveBytes + a.movesBytes));
}

/** What a game keeps, in each place. */
export function storedGame(client: MatrixClient, saveKey: string): StoredGame[] {
    return listStoredGames(client).filter((game) => game.saveKey === saveKey);
}

/** Whether a game has a save at a place. */
export async function hasSave(client: MatrixClient, saveKey: string, location: WebxdcSaveLocation): Promise<boolean> {
    const save = await loadWebxdcSave(client, saveKey, location);
    return !!save && Object.keys(save.data).length > 0;
}

/** Forgets some of what a game keeps: each of these. */
export async function clearStoredGames(
    client: MatrixClient,
    stored: StoredGame[],
    what: { save: boolean; moves: boolean },
): Promise<void> {
    for (const game of stored) {
        if (what.save && game.saveBytes > 0) await clearWebxdcSave(client, game.saveKey, game.location);
        if (what.moves && game.movesBytes > 0) await replaceAccountMoves(client, game.saveKey, []);
    }
}
