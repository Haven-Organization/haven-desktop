/*
 * Haven apps framework - the user's own choices about their apps, from Settings > Apps: turning
 * apps off altogether, and hiding individual apps (built-in ones, widgets and games) without
 * removing them. Kept in account data, like pins (pinnedApps.ts), so they follow the user across
 * devices.
 *
 * A hidden app, or any app while apps are turned off, is left out wherever apps can be opened:
 * the Apps button and picker, the space bar's pinned apps, and opening one by its action. Its pin
 * and its place in the user's apps are kept, so showing it again puts everything back.
 */

import { useEffect, useState } from "react";
import { ClientEvent, type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";
import { deepCompare } from "matrix-js-sdk/src/utils";

import { appsOffByDefault } from "./config";

export const APP_PREFERENCES_EVENT_TYPE = "software.haven.app_preferences";

export interface AppPreferences {
    /**
     * Every app turned off, as when the host turns them off in config. Until the user chooses, the
     * host's default ("haven.apps.off_by_default"), so the host can change it for those who haven't.
     */
    disabled: boolean;
    /** Ids of apps the user has hidden. */
    hidden: string[];
}

// Same narrowly-typed escape hatch as pinnedApps.ts: Haven's account data type isn't part of the
// SDK's closed map of known types.
type UntypedAccountDataClient = {
    getAccountData(type: string): MatrixEvent | undefined;
    setAccountDataRaw(type: string, content: Record<string, unknown>): Promise<unknown>;
};
const asUntyped = (client: MatrixClient): UntypedAccountDataClient => client as unknown as UntypedAccountDataClient;

/**
 * What this client last saved and hasn't seen come back over sync yet. Saving doesn't wait for that
 * echo, which can take minutes (say, while a fresh login's first sync is still running), so the
 * choice shows at once; the echo, or a failed save, ends it.
 */
const unconfirmed = new WeakMap<MatrixClient, Record<string, unknown>>();
const localListeners = new Set<() => void>();
const notifyLocal = (): void => localListeners.forEach((listener) => listener());

function contentOf(client: MatrixClient): Record<string, unknown> {
    return unconfirmed.get(client) ?? asUntyped(client).getAccountData(APP_PREFERENCES_EVENT_TYPE)?.getContent() ?? {};
}

function preferencesFrom(content: Record<string, unknown>): AppPreferences {
    const hidden = Array.isArray(content.hidden)
        ? content.hidden.filter((id): id is string => typeof id === "string")
        : [];
    const disabled = typeof content.disabled === "boolean" ? content.disabled : appsOffByDefault();
    return { disabled, hidden };
}

export function getAppPreferences(client: MatrixClient | null | undefined): AppPreferences {
    if (!client) return { disabled: appsOffByDefault(), hidden: [] };
    return preferencesFrom(contentOf(client));
}

/** Whether the user lets this app show: apps aren't turned off, and it isn't hidden. */
export function isAppShownByUser(client: MatrixClient | null | undefined, appId: string): boolean {
    const prefs = getAppPreferences(client);
    return !prefs.disabled && !prefs.hidden.includes(appId);
}

async function writePreferences(client: MatrixClient, next: Partial<AppPreferences>): Promise<void> {
    // Keeps any fields a newer version of Haven added.
    const content = { ...contentOf(client), ...next };
    unconfirmed.set(client, content);
    notifyLocal();

    let saved = false;
    const settle = (): void => {
        client.removeListener(ClientEvent.AccountData, onEcho);
        if (unconfirmed.get(client) !== content) return;
        unconfirmed.delete(client);
        notifyLocal();
    };
    // This save's echo; once saved, any later write (such as another device's) is the server's latest.
    function onEcho(ev: MatrixEvent): void {
        if (ev.getType() !== APP_PREFERENCES_EVENT_TYPE) return;
        if (saved || deepCompare(ev.getContent(), content)) settle();
    }
    client.on(ClientEvent.AccountData, onEcho);
    try {
        await asUntyped(client).setAccountDataRaw(APP_PREFERENCES_EVENT_TYPE, content);
        saved = true;
    } catch (e) {
        settle();
        throw e;
    }
}

export function setAppsDisabled(client: MatrixClient, disabled: boolean): Promise<void> {
    return writePreferences(client, { hidden: getAppPreferences(client).hidden, disabled });
}

export function setAppHidden(client: MatrixClient, appId: string, hidden: boolean): Promise<void> {
    const prefs = getAppPreferences(client);
    const others = prefs.hidden.filter((id) => id !== appId);
    // Only the hidden list: writing `disabled` too would fix the host's default as the user's choice.
    return writePreferences(client, { hidden: hidden ? [...others, appId] : others });
}

/** Live-updating {@link getAppPreferences}, kept in sync with account data across devices. */
export function useAppPreferences(client: MatrixClient): AppPreferences {
    const [prefs, setPrefs] = useState<AppPreferences>(() => getAppPreferences(client));

    useEffect(() => {
        setPrefs(getAppPreferences(client));
        const onAccountData = (ev: MatrixEvent): void => {
            if (ev.getType() === APP_PREFERENCES_EVENT_TYPE) setPrefs(getAppPreferences(client));
        };
        const onLocal = (): void => setPrefs(getAppPreferences(client));
        client.on(ClientEvent.AccountData, onAccountData);
        localListeners.add(onLocal);
        return () => {
            client.removeListener(ClientEvent.AccountData, onAccountData);
            localListeners.delete(onLocal);
        };
    }, [client]);

    return prefs;
}
