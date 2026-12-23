/*
 * Haven apps framework - multiple accounts: keeping the signed-in account in the list, and the
 * list for React.
 */

import { useSyncExternalStore } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import PlatformPeg from "../../../../element-web/apps/web/src/PlatformPeg";
import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import {
    MULTI_ACCOUNT_LAB,
    addingAccountFrom,
    listAccounts,
    onAccountsChanged,
    recordSignedInAccount,
    setPickleKeyAccess,
    signedInSession,
    type StoredAccount,
} from "./accounts";
import { startSecondarySync } from "./secondarySync";

setPickleKeyAccess({
    get: async (userId, deviceId) => (await PlatformPeg.get()?.getPickleKey(userId, deviceId)) ?? null,
    destroy: async (userId, deviceId) => PlatformPeg.get()?.destroyPickleKey(userId, deviceId),
});

/**
 * Keeps the signed-in account in the list, with its current name and avatar: once its client has
 * started, and whenever the multi-account UI is opened (the lab may have been turned on since).
 */
export async function noteSignedInAccount(client: MatrixClient): Promise<void> {
    if (!SettingsStore.getValue(MULTI_ACCOUNT_LAB) && !listAccounts().length && !addingAccountFrom()) return;
    const userId = client.getUserId();
    if (!userId || client.isGuest()) return;
    // A switch or Add Account started while the profile loads must not be recorded against this
    // account (see recordSignedInAccount).
    const since = signedInSession();
    const profile = await client.getProfileInfo(userId).catch(() => undefined);
    recordSignedInAccount(
        {
            userId,
            deviceId: client.getDeviceId() ?? undefined,
            hsUrl: client.getHomeserverUrl(),
            displayName: profile?.displayname,
            avatarUrl: profile?.avatar_url,
        },
        since,
    );
}

let labWatcher: string | undefined;

/**
 * Once the primary client has started: keeps its account in the list and starts Secondary Sync,
 * now if the lab is on or else when it's turned on.
 */
export function startMultiAccount(client: MatrixClient): void {
    void noteSignedInAccount(client);
    if (labWatcher) SettingsStore.unwatchSetting(labWatcher);
    labWatcher = undefined;
    if (SettingsStore.getValue(MULTI_ACCOUNT_LAB)) {
        startSecondarySync(client);
        return;
    }
    labWatcher = SettingsStore.watchSetting(MULTI_ACCOUNT_LAB, null, () => {
        if (!SettingsStore.getValue(MULTI_ACCOUNT_LAB)) return;
        SettingsStore.unwatchSetting(labWatcher!);
        labWatcher = undefined;
        startSecondarySync(client);
    });
}

let cachedJson = "";
let cached: StoredAccount[] = [];

function snapshot(): StoredAccount[] {
    const accounts = listAccounts();
    const json = JSON.stringify(accounts);
    if (json !== cachedJson) {
        cachedJson = json;
        cached = accounts;
    }
    return cached;
}

/** The user's accounts, the signed-in one included. */
export function useAccounts(): StoredAccount[] {
    return useSyncExternalStore(onAccountsChanged, snapshot);
}
