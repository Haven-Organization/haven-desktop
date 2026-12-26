/*
 * Haven apps framework - multiple accounts (the feature_haven_multi_account lab)
 *
 * Haven signs in to one account at a time, the Primary Sync account, whose session lives where it
 * always has: the mx_* localStorage keys, and its tokens in the "account" IndexedDB table. Every
 * other account the user added keeps a copy of its session here, so switching is: save the
 * current session, put the other one in its place, and reload.
 *
 * Each account's databases (the sync store and the Rust crypto store) are its own, named with the
 * account's prefix: "" for the account that was signed in first (the standard names, so nothing
 * moves for anyone who never adds an account), "haven-<n>" for each one added. The prefix of the
 * session in the mx_* keys is kept in haven_db_prefix, which is read before the client is made.
 */

import { logger } from "matrix-js-sdk/src/logger";
import { createClient } from "matrix-js-sdk/src/matrix";

import * as StorageAccess from "../../../../element-web/apps/web/src/utils/StorageAccess";
import {
    ACCESS_TOKEN_NAME,
    ACCESS_TOKEN_STORAGE_KEY,
    REFRESH_TOKEN_STORAGE_KEY,
    tryDecryptToken,
} from "../../../../element-web/apps/web/src/utils/tokens/tokens";
import { clearSealedWidgetStorage } from "../widgetApps/sealedWidgetStorage";

export const MULTI_ACCOUNT_LAB = "feature_haven_multi_account";

/** What Haven shows and needs to know about an account, without its session. */
export interface StoredAccount {
    userId: string;
    deviceId?: string;
    hsUrl?: string;
    /** Prefix of the account's databases: "" for the standard names. */
    dbPrefix: string;
    displayName?: string;
    avatarUrl?: string;
    /**
     * Whether Haven connects to this account in the background while another account is primary
     * (Secondary Sync). Off by default: off, nothing connects to it at all, and its rooms aren't
     * shown even if some are turned on (they're kept for when it's turned on again).
     */
    secondaryEnabled?: boolean;
    /** Rooms of this account that Secondary Sync shows while another account is primary. */
    secondaryRooms?: string[];
    /** Typed as "/<shortcut> message" in a composer, sends that message as this account (shortcuts.ts). */
    shortcut?: string;
}

/** An account's session: its mx_* localStorage values and its stored (encrypted) tokens. */
interface SessionSnapshot {
    local: Record<string, string>;
    tokens: Record<string, unknown>;
}

const ACCOUNTS_KEY = "haven_accounts";
const DB_PREFIX_KEY = "haven_db_prefix";
/** Set while signing in to an added account: the account to go back to on Cancel. */
const ADDING_FROM_KEY = "haven_adding_account_from";
/** In sessionStorage while this run of the app is adding an account (see cancelAbandonedAddAccount). */
const ADDING_THIS_RUN_KEY = "haven_adding_account";
const SNAPSHOT_KEY_PREFIX = "haven_session:";

/** The localStorage keys that belong to the signed-in session (everything else is shared). */
const SESSION_LOCAL_KEYS = [
    "mx_hs_url",
    "mx_is_url",
    "mx_user_id",
    "mx_device_id",
    "mx_is_guest",
    "mx_has_access_token",
    "mx_has_refresh_token",
    "mx_has_pickle_key",
    "mx_access_token_fallback",
    "mx_refresh_token_fallback",
    "mx_oidc_client_id",
    "mx_soft_logout",
    "mx_crypto_initialised",
    "mx_last_room_id",
];
const SESSION_TOKEN_KEYS = [ACCESS_TOKEN_STORAGE_KEY, REFRESH_TOKEN_STORAGE_KEY];

/** The keys clearStorage must put back after wiping localStorage, so the other accounts stay. */
export const MULTI_ACCOUNT_LOCAL_KEYS = [ACCOUNTS_KEY];

export function listAccounts(): StoredAccount[] {
    try {
        const parsed = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? "[]");
        return Array.isArray(parsed) ? parsed.filter((a) => typeof a?.userId === "string") : [];
    } catch {
        return [];
    }
}

function writeAccounts(accounts: StoredAccount[]): void {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
    listeners.forEach((l) => l());
}

const listeners = new Set<() => void>();

/** Calls `listener` whenever the account list changes. Returns the unsubscribe function. */
export function onAccountsChanged(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The prefix of the signed-in session's databases ("" for the standard names). */
export function currentDbPrefix(): string {
    return localStorage.getItem(DB_PREFIX_KEY) ?? "";
}

/** The sync store's name (IndexedDBStore dbName) for an account's prefix. */
export function syncStoreName(prefix = currentDbPrefix()): string {
    return prefix ? `${prefix}-riot-web-sync` : "riot-web-sync";
}

/** The Rust crypto store's prefix for an account's prefix (undefined is the SDK's standard one). */
export function cryptoStorePrefix(prefix = currentDbPrefix()): string | undefined {
    return prefix || undefined;
}

/** Whether the signed-in session is the account that keeps the standard database names. */
export function isOriginalAccount(): boolean {
    return currentDbPrefix() === "";
}

function nextDbPrefix(accounts: StoredAccount[]): string {
    const used = new Set(accounts.map((a) => a.dbPrefix));
    let n = 2;
    while (used.has(`haven-${n}`)) n++;
    return `haven-${n}`;
}

async function snapshotSession(): Promise<SessionSnapshot> {
    const local: Record<string, string> = {};
    for (const key of SESSION_LOCAL_KEYS) {
        const value = localStorage.getItem(key);
        if (value !== null) local[key] = value;
    }
    const tokens: Record<string, unknown> = {};
    for (const key of SESSION_TOKEN_KEYS) {
        const value = await StorageAccess.idbLoad("account", key).catch(() => undefined);
        if (value !== undefined) tokens[key] = value;
    }
    return { local, tokens };
}

/** Removes the signed-in session from the mx_* keys and the token table. */
async function clearSessionKeys(): Promise<void> {
    for (const key of SESSION_LOCAL_KEYS) localStorage.removeItem(key);
    for (const key of SESSION_TOKEN_KEYS) await StorageAccess.idbDelete("account", key).catch(() => {});
}

async function restoreSnapshot(snapshot: SessionSnapshot): Promise<void> {
    await clearSessionKeys();
    for (const [key, value] of Object.entries(snapshot.local)) localStorage.setItem(key, value);
    for (const [key, value] of Object.entries(snapshot.tokens)) await StorageAccess.idbSave("account", key, value);
}

async function saveSnapshot(userId: string, snapshot: SessionSnapshot): Promise<void> {
    await StorageAccess.idbSave("account", SNAPSHOT_KEY_PREFIX + userId, snapshot);
}

async function loadSnapshot(userId: string): Promise<SessionSnapshot | undefined> {
    return StorageAccess.idbLoad("account", SNAPSHOT_KEY_PREFIX + userId).catch(() => undefined);
}

/** The stored sessions of every account, for clearStorage to put back. */
export async function loadAllSnapshots(): Promise<Record<string, SessionSnapshot>> {
    const all: Record<string, SessionSnapshot> = {};
    for (const account of listAccounts()) {
        const snapshot = await loadSnapshot(account.userId);
        if (snapshot) all[account.userId] = snapshot;
    }
    return all;
}

export async function restoreAllSnapshots(all: Record<string, SessionSnapshot>): Promise<void> {
    for (const [userId, snapshot] of Object.entries(all)) await saveSnapshot(userId, snapshot);
}

/** The signed-in session's account and databases. */
export interface SignedInSession {
    userId: string | null;
    dbPrefix: string;
}

export function signedInSession(): SignedInSession {
    return { userId: localStorage.getItem("mx_user_id"), dbPrefix: currentDbPrefix() };
}

/**
 * Records the signed-in account in the list (adding it, or refreshing its name and avatar), once
 * its client has started. Ends an Add Account sign-in.
 *
 * `since` is the session when the caller started waiting (for the profile, say): if an account
 * switch or Add Account has changed it since, nothing is recorded. Otherwise the account would be
 * saved with the databases of the account being switched to.
 */
export function recordSignedInAccount(
    info: {
        userId: string;
        deviceId?: string;
        hsUrl?: string;
        displayName?: string;
        avatarUrl?: string;
    },
    since?: SignedInSession,
): void {
    if (since) {
        const now = signedInSession();
        if (now.userId !== since.userId || now.dbPrefix !== since.dbPrefix) return;
    }
    localStorage.removeItem(ADDING_FROM_KEY);
    sessionStorage.removeItem(ADDING_THIS_RUN_KEY);
    const accounts = listAccounts();
    const existing = accounts.find((a) => a.userId === info.userId);
    const updated: StoredAccount = {
        ...existing,
        ...info,
        // An account keeps the databases it was recorded with. Only a new sign-in (a new device)
        // takes the current ones.
        dbPrefix:
            existing && existing.deviceId === (info.deviceId ?? existing.deviceId)
                ? existing.dbPrefix
                : currentDbPrefix(),
    };
    if (existing && JSON.stringify(existing) === JSON.stringify(updated)) {
        return;
    }
    writeAccounts(existing ? accounts.map((a) => (a === existing ? updated : a)) : [...accounts, updated]);
}

/** Puts `userId`'s stored session in place of the signed-in one (which is saved) and reloads. */
export async function switchPrimary(userId: string): Promise<void> {
    const target = listAccounts().find((a) => a.userId === userId);
    const snapshot = target && (await loadSnapshot(userId));
    if (!target || !snapshot) throw new Error(`No stored session for ${userId}`);
    const current = localStorage.getItem("mx_user_id");
    if (current === userId) return;
    if (current) await saveSnapshot(current, await snapshotSession());
    await restoreSnapshot(snapshot);
    localStorage.setItem(DB_PREFIX_KEY, target.dbPrefix);
    window.location.reload();
}

/**
 * Saves the signed-in session and goes to the sign-in screen for another account, with fresh
 * databases. Signing in makes it the primary; Cancel (cancelAddAccount) goes back.
 */
export async function beginAddAccount(): Promise<void> {
    const current = localStorage.getItem("mx_user_id");
    if (current) {
        await saveSnapshot(current, await snapshotSession());
        localStorage.setItem(ADDING_FROM_KEY, current);
        sessionStorage.setItem(ADDING_THIS_RUN_KEY, "1");
    }
    await clearSessionKeys();
    localStorage.setItem(DB_PREFIX_KEY, nextDbPrefix(listAccounts()));
    window.location.reload();
}

/** The account an Add Account sign-in started from, if one is in progress. */
export function addingAccountFrom(): string | null {
    return localStorage.getItem(ADDING_FROM_KEY);
}

export async function cancelAddAccount(): Promise<void> {
    const from = addingAccountFrom();
    localStorage.removeItem(ADDING_FROM_KEY);
    sessionStorage.removeItem(ADDING_THIS_RUN_KEY);
    if (from) await switchPrimary(from);
}

/**
 * At startup: an Add Account sign-in that an earlier run of the app left unfinished (closed on
 * the sign-in screen or on the account provider's page) is cancelled, back to the account it
 * started from. Reloads within the sign-in keep it: its own reload to the sign-in screen and the
 * return from the provider (sessionStorage lasts through both, not a restart), and a return with
 * the provider's result (`signInCallback`) in any case. True when it's cancelling (and reloading).
 */
export async function cancelAbandonedAddAccount(signInCallback: boolean): Promise<boolean> {
    if (!addingAccountFrom() || signInCallback || sessionStorage.getItem(ADDING_THIS_RUN_KEY)) return false;
    try {
        await cancelAddAccount();
        return true;
    } catch (e) {
        // Its session is gone: stay on the sign-in screen, no longer adding.
        logger.warn("Couldn't go back to the account an unfinished Add Account started from", e);
        localStorage.removeItem(ADDING_FROM_KEY);
        return false;
    }
}

/**
 * At startup: puts right an account list that an earlier version saved wrongly. Opening the user
 * menu and then quickly adding or switching accounts could save the account that was signed in
 * first with another account's prefix, so two accounts shared one set of databases and switching
 * back failed to open its encryption store.
 *
 * The account signed in first is always first in the list and always has the standard databases.
 * So only when no account has the standard prefix, the standard encryption store still exists,
 * and the first account shares its prefix with another, is it given the standard prefix back.
 * Anything else is left alone. True when it repaired the list.
 */
export async function repairSharedPrefixes(): Promise<boolean> {
    const accounts = listAccounts();
    const first = accounts[0];
    if (!first || accounts.some((a) => a.dbPrefix === "")) return false;
    if (!accounts.some((a) => a !== first && a.dbPrefix === first.dbPrefix)) return false;

    const idb = StorageAccess.getIDBFactory();
    const databases = await idb?.databases?.().catch(() => undefined);
    if (!databases?.some((db) => db.name === `${cryptoStorePrefix("") ?? "matrix-js-sdk"}::matrix-sdk-crypto`)) {
        return false;
    }

    const wrongPrefix = first.dbPrefix;
    logger.warn(`Multi-account: ${first.userId} shared databases ${wrongPrefix}; giving it back the standard ones`);
    writeAccounts(accounts.map((a) => (a === first ? { ...a, dbPrefix: "" } : a)));
    if (localStorage.getItem("mx_user_id") === first.userId && currentDbPrefix() === wrongPrefix) {
        localStorage.setItem(DB_PREFIX_KEY, "");
    }
    return true;
}

/** Deletes an account's databases (sync store and crypto store). */
async function deleteDatabases(prefix: string): Promise<void> {
    const names = [
        `matrix-js-sdk:${syncStoreName(prefix)}`,
        `${cryptoStorePrefix(prefix) ?? "matrix-js-sdk"}::matrix-sdk-crypto`,
        `${cryptoStorePrefix(prefix) ?? "matrix-js-sdk"}::matrix-sdk-crypto-meta`,
    ];
    const idb = StorageAccess.getIDBFactory();
    if (!idb) return;
    await Promise.all(
        names.map(
            (name) =>
                new Promise<void>((resolve) => {
                    const req = idb.deleteDatabase(name);
                    req.onsuccess = req.onerror = req.onblocked = (): void => resolve();
                }),
        ),
    );
}

/** An account's access token, from its stored session. */
async function storedAccessToken(account: StoredAccount, snapshot: SessionSnapshot): Promise<string | undefined> {
    const stored = snapshot.local["mx_access_token_fallback"] ?? snapshot.tokens[ACCESS_TOKEN_STORAGE_KEY];
    if (typeof stored === "string") return stored;
    if (!stored || !account.deviceId) return undefined;
    const pickleKey = await getPickleKey(account.userId, account.deviceId);
    if (!pickleKey) return undefined;
    return tryDecryptToken(pickleKey, stored as Parameters<typeof tryDecryptToken>[1], ACCESS_TOKEN_NAME);
}

/** What a background client needs to sign in as an account that isn't the primary. */
export interface AccountCredentials {
    accessToken: string;
    /** The key of the account's encryption store (its pickle key), if it has one. */
    pickleKey?: string;
}

export async function loadAccountCredentials(account: StoredAccount): Promise<AccountCredentials | undefined> {
    const snapshot = await loadSnapshot(account.userId);
    if (!snapshot) return undefined;
    const accessToken = await storedAccessToken(account, snapshot);
    if (!accessToken) return undefined;
    const pickleKey = account.deviceId ? await getPickleKey(account.userId, account.deviceId) : null;
    return { accessToken, pickleKey: pickleKey ?? undefined };
}

/** Turns Secondary Sync on or off for an account as a whole. */
export function setSecondaryEnabled(userId: string, on: boolean): void {
    writeAccounts(listAccounts().map((a) => (a.userId === userId ? { ...a, secondaryEnabled: on } : a)));
}

/** Sets an account's composer shortcut, or removes it (shortcuts.ts checks it first). */
export function setAccountShortcut(userId: string, shortcut: string | undefined): void {
    writeAccounts(
        listAccounts().map((a) => {
            if (a.userId !== userId) return a;
            const { shortcut: _old, ...rest } = a;
            return shortcut ? { ...rest, shortcut } : rest;
        }),
    );
}

/** Turns Secondary Sync on or off for one of an account's rooms. */
export function setSecondaryRoom(userId: string, roomId: string, on: boolean): void {
    writeAccounts(
        listAccounts().map((a) => {
            if (a.userId !== userId) return a;
            const rooms = new Set(a.secondaryRooms ?? []);
            if (on) rooms.add(roomId);
            else rooms.delete(roomId);
            return { ...a, secondaryRooms: [...rooms] };
        }),
    );
}

let getPickleKey: (userId: string, deviceId: string) => Promise<string | null> = async () => null;
let destroyPickleKey: (userId: string, deviceId: string) => Promise<void> = async () => {};

/** Set by the app at startup (BasePlatform holds the pickle keys). */
export function setPickleKeyAccess(access: {
    get: (userId: string, deviceId: string) => Promise<string | null>;
    destroy: (userId: string, deviceId: string) => Promise<void>;
}): void {
    getPickleKey = access.get;
    destroyPickleKey = access.destroy;
}

/**
 * Signs out an account that isn't the primary and deletes everything Haven kept for it. (The
 * primary signs out through the normal Sign out, which then calls forgetSignedInAccount.)
 */
export async function removeAccount(userId: string): Promise<void> {
    const account = listAccounts().find((a) => a.userId === userId);
    if (!account || userId === localStorage.getItem("mx_user_id")) return;
    const snapshot = await loadSnapshot(userId);
    if (snapshot && account.hsUrl) {
        try {
            const accessToken = await storedAccessToken(account, snapshot);
            if (accessToken) {
                await createClient({ baseUrl: account.hsUrl, accessToken, userId }).logout(true);
            }
        } catch (e) {
            logger.warn(`Couldn't sign out ${userId}; forgetting it anyway`, e);
        }
    }
    await forget(account);
}

async function forget(account: StoredAccount): Promise<void> {
    await clearSealedWidgetStorage(account.userId);
    await deleteDatabases(account.dbPrefix);
    await StorageAccess.idbDelete("account", SNAPSHOT_KEY_PREFIX + account.userId).catch(() => {});
    if (account.deviceId) await destroyPickleKey(account.userId, account.deviceId).catch(() => {});
    writeAccounts(listAccounts().filter((a) => a.userId !== account.userId));
}

/**
 * After the primary signed out: whether another stored account can take over. If so, removes the
 * signed-out one, makes the next one primary, and reloads. Called once the signed-out session's
 * own storage is cleared (Lifecycle.clearLoggedOutStorage).
 */
export async function takeOverAfterSignOut(signedOutUserId: string | null): Promise<boolean> {
    const accounts = listAccounts();
    const signedOut = accounts.find((a) => a.userId === signedOutUserId);
    const next = accounts.find((a) => a.userId !== signedOutUserId);
    if (signedOut) await forget(signedOut);
    if (!next) return false;
    await switchPrimary(next.userId);
    return true;
}
