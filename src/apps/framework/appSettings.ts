/*
 * Haven apps framework - the user's settings for each of their widget and game apps, added or
 * bundled by the host: the room a widget runs in, and where a game keeps its moves. In account
 * data, by app id, so they follow the user across devices.
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { type WebxdcSaveLocation } from "../../../element-web/apps/web/src/utils/webxdc";
import { type WebxdcMovesLocation } from "../../../element-web/apps/web/src/utils/webxdcMovesLocation";
import { changeAccountData, readAccountData, useAccountData } from "./accountData";

export const APP_SETTINGS_EVENT_TYPE = "software.haven.app_settings";

export interface AppSettings {
    /** A widget: the room it runs in, or null for none. Undefined when the user hasn't chosen. */
    roomId?: string | null;
    /** A widget: changes to it that the user chose not to take (see widgetApps/widgetUpdates.ts). */
    ignoredUpdate?: string;
    /** A game: where its moves are kept. The account, unless it says otherwise. */
    moves?: WebxdcMovesLocation;
    /** A game: whether to say when it makes a move that's kept nowhere. Yes, unless the user said not to. */
    warnUnkept?: boolean;
    /** A game bundled by the host: whether it keeps moves at all, once it's been opened. */
    usesMoves?: boolean;
    /** A game: where its save is kept. The account, unless it says otherwise. */
    saves?: WebxdcSaveLocation;
    /** A game bundled by the host: what its save and moves are kept under, once it's been opened. */
    saveKey?: string;
}

function movesFrom(value: unknown): WebxdcMovesLocation | undefined {
    if (!value || typeof value !== "object") return undefined;
    const { kind, room_id: roomId, event_id: eventId } = value as Record<string, unknown>;
    if (kind === "account" || kind === "none") return { kind };
    if (kind === "room" && typeof roomId === "string" && typeof eventId === "string") return { kind, roomId, eventId };
    return undefined;
}

function savesFrom(value: unknown): WebxdcSaveLocation | undefined {
    if (!value || typeof value !== "object") return undefined;
    const { kind, room_id: roomId } = value as Record<string, unknown>;
    if (kind === "account") return { kind };
    return kind === "room" && typeof roomId === "string" ? { kind, roomId } : undefined;
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

function settingsOf(content: Record<string, unknown> | undefined, appId: string): Record<string, unknown> {
    const apps = content?.apps as Record<string, unknown> | undefined;
    const own = apps && Object.prototype.hasOwnProperty.call(apps, appId) ? apps[appId] : undefined;
    return own && typeof own === "object" ? (own as Record<string, unknown>) : {};
}

export function getAppSettings(client: MatrixClient, appId: string): AppSettings {
    const stored = settingsOf(readAccountData(client, APP_SETTINGS_EVENT_TYPE), appId);
    return {
        roomId: stored.room_id === null ? null : text(stored.room_id),
        ignoredUpdate: text(stored.ignored_update),
        moves: movesFrom(stored.moves),
        saves: savesFrom(stored.saves),
        warnUnkept: typeof stored.warn_unkept === "boolean" ? stored.warn_unkept : undefined,
        usesMoves: typeof stored.uses_moves === "boolean" ? stored.uses_moves : undefined,
        saveKey: text(stored.save_key),
    };
}

/** Changes an app's settings. A field given as undefined is cleared; one left out is kept. */
export function setAppSettings(client: MatrixClient, appId: string, change: AppSettings): Promise<void> {
    return changeAccountData(client, APP_SETTINGS_EVENT_TYPE, (content) => {
        const next: Record<string, unknown> = { ...settingsOf(content, appId) };
        const put = (key: string, value: unknown): void => {
            if (value === undefined) delete next[key];
            else next[key] = value;
        };
        if ("roomId" in change) put("room_id", change.roomId);
        if ("ignoredUpdate" in change) put("ignored_update", change.ignoredUpdate);
        if ("saveKey" in change) put("save_key", change.saveKey);
        if ("warnUnkept" in change) put("warn_unkept", change.warnUnkept);
        if ("usesMoves" in change) put("uses_moves", change.usesMoves);
        if ("saves" in change) {
            const { saves } = change;
            put("saves", saves?.kind === "room" ? { kind: "room", room_id: saves.roomId } : saves);
        }
        if ("moves" in change) {
            const { moves } = change;
            put(
                "moves",
                moves?.kind === "room"
                    ? { kind: "room", room_id: moves.roomId, event_id: moves.eventId }
                    : moves && { kind: moves.kind },
            );
        }
        return { ...content, apps: { ...(content?.apps as object | undefined), [appId]: next } };
    });
}

/** Forgets an app's settings, when it's removed. */
export function clearAppSettings(client: MatrixClient, appIds: string[]): Promise<void> {
    return changeAccountData(client, APP_SETTINGS_EVENT_TYPE, (content) => {
        const apps = { ...(content?.apps as Record<string, unknown> | undefined) };
        if (!appIds.some((id) => id in apps)) return undefined;
        for (const id of appIds) delete apps[id];
        return { ...content, apps };
    });
}

const TYPES = [APP_SETTINGS_EVENT_TYPE];
const readContent = (client: MatrixClient): Record<string, unknown> | undefined =>
    readAccountData(client, APP_SETTINGS_EVENT_TYPE);

/** Live {@link getAppSettings}. */
export function useAppSettings(client: MatrixClient, appId: string): AppSettings {
    useAccountData(client, TYPES, readContent);
    return getAppSettings(client, appId);
}
