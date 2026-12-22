/*
 * Haven apps framework - multiple accounts: Secondary Sync.
 *
 * For each account other than the primary that has rooms turned on (Settings > Account > Manage
 * Accounts), a background client syncs just those rooms and lends them to the primary's room list
 * (borrowedRooms.ts). It syncs with Sliding Sync (a room subscription per room) unless the user
 * chose Legacy Sync or the homeserver doesn't support Sliding Sync, in which case it's /sync with a
 * filter on those rooms.
 *
 * Each background client opens the account's own encryption store (its database prefix), so it
 * can decrypt and send in encrypted rooms like the account did when it was primary.
 */

import {
    ClientEvent,
    Filter,
    MemoryStore,
    PendingEventOrdering,
    RoomEvent,
    createClient,
    decodeBase64,
    type MatrixClient,
    type Room,
} from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { MSC3575_WILDCARD, SlidingSync, SlidingSyncEvent, SlidingSyncState } from "matrix-js-sdk/src/sliding-sync";
import { logger } from "matrix-js-sdk/src/logger";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import {
    MULTI_ACCOUNT_LAB,
    cryptoStorePrefix,
    listAccounts,
    loadAccountCredentials,
    onAccountsChanged,
    type StoredAccount,
} from "./accounts";
import { borrowRoom, installBorrowedRooms, returnRoom, returnRoomsOf } from "./borrowedRooms";
import { getSendAsMap, onSendAsChanged, refreshJoinedRooms, watchSendAs } from "./sendAs";

export type SyncMethod = "sliding" | "legacy";

const SLIDING_SYNC_TIMEOUT_MS = 20 * 1000;
const TIMELINE_LIMIT = 20;
/** Everything about a room, like the primary's subscription for encrypted rooms. */
const ROOM_SUBSCRIPTION = { timeline_limit: TIMELINE_LIMIT, required_state: [[MSC3575_WILDCARD, MSC3575_WILDCARD]] };

/**
 * Makes every request name the subscribed rooms. The SDK names each one only once, as MSC3575
 * servers remembered them, but MSC4186 ones (Synapse) only send rooms the request itself asks for.
 * The primary's rooms are also in its lists, which go in every request; here there are no lists, so
 * without this the rooms get their first messages and then nothing new.
 */
export function keepRoomSubscriptions(slidingSync: SlidingSync): void {
    slidingSync.on(SlidingSyncEvent.Lifecycle, (state) => {
        if (state !== SlidingSyncState.Complete) return;
        // Private to the SDK: the rooms it won't name again.
        (slidingSync as unknown as { confirmedRoomSubscriptions: Set<string> }).confirmedRoomSubscriptions.clear();
    });
}

interface Secondary {
    account: StoredAccount;
    client: MatrixClient;
    /** The Secondary Sync Method setting it started with. */
    preferred: SyncMethod;
    /** The sync it uses: the setting, or Legacy Sync on a server without Sliding Sync. */
    method: SyncMethod;
    rooms: Set<string>;
    slidingSync?: SlidingSync;
}

let primary: MatrixClient | null = null;
const secondaries = new Map<string, Secondary>();
/** Accounts being started, so a reconcile while one starts doesn't start it twice. */
const starting = new Map<string, Promise<void>>();
let unsubscribe: (() => void) | undefined;
let settingWatchers: string[] = [];

/** Which sync to use: the user's choice, unless it's Sliding Sync and the server lacks it. */
export async function chooseSyncMethod(client: MatrixClient, preferred: SyncMethod): Promise<SyncMethod> {
    if (preferred === "legacy") return "legacy";
    const supported = await client.doesServerSupportUnstableFeature("org.matrix.simplified_msc3575").catch(() => false);
    return supported ? "sliding" : "legacy";
}

/**
 * The rooms to sync for an account: none at all while its Secondary Sync is turned off; otherwise
 * the rooms turned on for it, and the rooms it's chosen to send in (so it can encrypt there) or is
 * posting to (requestRoom). With Secondary Sync off for it, only the last.
 */
function wantedRooms(account: StoredAccount): Set<string> {
    const posting = requested.get(account.userId) ?? [];
    if (!account.secondaryEnabled) return new Set(posting);
    const sendAs = primary ? getSendAsMap(primary) : {};
    const sendingIn = Object.keys(sendAs).filter((roomId) => sendAs[roomId] === account.userId);
    return new Set([...(account.secondaryRooms ?? []), ...sendingIn, ...posting]);
}

/** Rooms synced for each account only to post there, for the rest of the session. */
const requested = new Map<string, Set<string>>();

/** Syncs a room for an account without showing it in the room list. See waitForSecondaryRoom. */
export function requestRoom(userId: string, roomId: string): void {
    const rooms = requested.get(userId) ?? new Set();
    if (rooms.has(roomId)) return;
    requested.set(userId, rooms.add(roomId));
    queueReconcile();
}

/** The rooms an account shows in the room list (the others it syncs are only for sending). */
function shownRooms(account: StoredAccount): Set<string> {
    return new Set(account.secondaryEnabled ? (account.secondaryRooms ?? []) : []);
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
    return a.size === b.size && [...a].every((x) => b.has(x));
}

/** Lends `room` to the primary if it's one of the account's turned-on rooms and it's in it. */
function considerRoom(secondary: Secondary, room: Room): void {
    roomWaiters.get(`${secondary.account.userId} ${room.roomId}`)?.forEach((resolve) => resolve());
    if (!shownRooms(secondary.account).has(room.roomId)) {
        returnRoom(room.roomId, secondary.client);
        return;
    }
    if (room.getMyMembership() === KnownMembership.Join) borrowRoom(room, secondary.client);
    else returnRoom(room.roomId, secondary.client);
}

/** Secret storage keys handed to an account's client while it's being verified (verifyAccount.ts). */
const secretStorageKeys = new Map<string, { keyId: string; key: Uint8Array<ArrayBuffer> }>();

/** Lets an account's client read its secret storage with `key` until `clear` is called. */
export function provideSecretStorageKey(
    userId: string,
    keyId: string,
    key: Uint8Array<ArrayBuffer>,
): { clear: () => void } {
    secretStorageKeys.set(userId, { keyId, key });
    return { clear: () => secretStorageKeys.delete(userId) };
}

/**
 * A client for one of the user's other accounts, with its encryption (its own database, as
 * verified when it signed in), not syncing. Undefined without a stored session for it.
 */
export async function createAccountClient(account: StoredAccount): Promise<MatrixClient | undefined> {
    if (!account.hsUrl || !account.deviceId) return undefined;
    const credentials = await loadAccountCredentials(account);
    if (!credentials) {
        logger.warn(`Multi-account: no stored session for ${account.userId}`);
        return undefined;
    }

    const client = createClient({
        baseUrl: account.hsUrl,
        accessToken: credentials.accessToken,
        userId: account.userId,
        deviceId: account.deviceId,
        timelineSupport: true,
        store: new MemoryStore(),
        cryptoCallbacks: {
            getSecretStorageKey: async ({ keys }) => {
                const provided = secretStorageKeys.get(account.userId);
                return provided && keys[provided.keyId] ? [provided.keyId, provided.key] : null;
            },
        },
    });

    const pickleKey = credentials.pickleKey;
    await client.initRustCrypto({
        cryptoDatabasePrefix: cryptoStorePrefix(account.dbPrefix),
        // As Lifecycle does for the primary: a 256-bit pickle key is the store's key, an older
        // one its password.
        storageKey: pickleKey?.length === 43 ? decodeBase64(pickleKey) : undefined,
        storagePassword: pickleKey && pickleKey.length !== 43 ? pickleKey : undefined,
    });
    return client;
}

async function startSecondary(account: StoredAccount): Promise<void> {
    const rooms = wantedRooms(account);
    if (!rooms.size || !account.hsUrl || !account.deviceId) return;
    const client = await createAccountClient(account);
    if (!client) return;

    const preferred = SettingsStore.getValue("Haven.secondarySyncMethod");
    const method = await chooseSyncMethod(client, preferred);
    const secondary: Secondary = { account, client, preferred, method, rooms };

    client.on(ClientEvent.Room, (room) => considerRoom(secondary, room));
    client.on(RoomEvent.MyMembership, (room) => considerRoom(secondary, room));
    client.on(ClientEvent.Sync, (state, _prev, data) => {
        if (state === "ERROR") logger.warn(`Secondary Sync: ${account.userId} sync error`, data?.error);
    });

    const opts = {
        lazyLoadMembers: true,
        pendingEventOrdering: PendingEventOrdering.Detached,
        initialSyncLimit: TIMELINE_LIMIT,
    };
    if (method === "sliding") {
        secondary.slidingSync = new SlidingSync(
            client.baseUrl,
            new Map(),
            ROOM_SUBSCRIPTION,
            client,
            SLIDING_SYNC_TIMEOUT_MS,
        );
        keepRoomSubscriptions(secondary.slidingSync);
        secondary.slidingSync.modifyRoomSubscriptions(new Set(rooms));
        await client.startClient({ ...opts, slidingSync: secondary.slidingSync });
    } else {
        const filter = new Filter(account.userId);
        filter.setDefinition({
            room: {
                rooms: [...rooms],
                timeline: { limit: TIMELINE_LIMIT },
                state: { lazy_load_members: true },
            },
            presence: { not_types: ["*"] },
        });
        await client.startClient({ ...opts, filter });
    }
    secondaries.set(account.userId, secondary);
    logger.info(`Secondary Sync: ${account.userId}, ${rooms.size} rooms, ${method} sync`);
}

function stopSecondary(userId: string): void {
    const secondary = secondaries.get(userId);
    if (!secondary) return;
    secondaries.delete(userId);
    returnRoomsOf(secondary.client);
    secondary.client.stopClient();
    secondary.client.removeAllListeners();
}

/** Brings the background clients in line with the accounts and their turned-on rooms. */
async function reconcile(): Promise<void> {
    if (!primary) return;
    const myUserId = primary.getUserId();
    const enabled = SettingsStore.getValue(MULTI_ACCOUNT_LAB);
    const preferred = SettingsStore.getValue("Haven.secondarySyncMethod");
    const accounts = enabled ? listAccounts().filter((a) => a.userId !== myUserId) : [];

    for (const userId of [...secondaries.keys()]) {
        if (!accounts.some((a) => a.userId === userId)) stopSecondary(userId);
    }

    for (const account of accounts) {
        void refreshJoinedRooms(account);
        if (starting.has(account.userId)) continue;
        const rooms = wantedRooms(account);
        const secondary = secondaries.get(account.userId);

        // All its rooms turned off, or the sync method changed: stop (and start again if needed).
        if (secondary && (!rooms.size || secondary.preferred !== preferred)) stopSecondary(account.userId);

        const current = secondaries.get(account.userId);
        if (current) {
            if (sameSet(current.rooms, rooms)) {
                // Same rooms synced, but which are shown may have changed.
                current.account = account;
                for (const room of current.client.getRooms()) considerRoom(current, room);
                continue;
            }
            current.rooms = rooms;
            current.account = account;
            // Rooms no longer shown (or synced) go back; newly shown ones are lent below.
            for (const room of current.client.getRooms()) considerRoom(current, room);
            if (current.slidingSync) {
                current.slidingSync.modifyRoomSubscriptions(new Set(rooms));
                for (const roomId of rooms) {
                    const room = current.client.getRoom(roomId);
                    if (room) considerRoom(current, room);
                }
            } else {
                // A /sync filter can't change on a running client: start again with the new one.
                stopSecondary(account.userId);
            }
        }

        if (!secondaries.has(account.userId) && rooms.size) {
            const start = startSecondary(account)
                .catch((e) => logger.error(`Secondary Sync: couldn't start ${account.userId}`, e))
                .finally(() => starting.delete(account.userId));
            starting.set(account.userId, start);
        }
    }
}

let reconcileQueued = false;
function queueReconcile(): void {
    if (reconcileQueued) return;
    reconcileQueued = true;
    void Promise.all(starting.values()).then(() => {
        reconcileQueued = false;
        void reconcile();
    });
}

/** Starts Secondary Sync for the primary client (once its client has started). */
export function startSecondarySync(client: MatrixClient): void {
    if (primary === client) return;
    stopSecondarySync();
    primary = client;
    installBorrowedRooms(client);
    const unwatchAccounts = onAccountsChanged(queueReconcile);
    const unwatchSendAs = watchSendAs(client);
    const unwatchSendAsChanges = onSendAsChanged(queueReconcile);
    unsubscribe = () => {
        unwatchAccounts();
        unwatchSendAs();
        unwatchSendAsChanges();
    };
    settingWatchers = [
        SettingsStore.watchSetting(MULTI_ACCOUNT_LAB, null, queueReconcile),
        SettingsStore.watchSetting("Haven.secondarySyncMethod", null, queueReconcile),
    ];
    queueReconcile();
}

export function stopSecondarySync(): void {
    unsubscribe?.();
    unsubscribe = undefined;
    settingWatchers.forEach((ref) => SettingsStore.unwatchSetting(ref));
    settingWatchers = [];
    for (const userId of [...secondaries.keys()]) stopSecondary(userId);
    primary = null;
}

/** The background client of an account, while it's syncing rooms for the primary. */
export function getSecondaryClient(userId: string): MatrixClient | undefined {
    return secondaries.get(userId)?.client;
}

/** How an account's rooms are being synced, if they are. */
export function getSecondarySyncMethod(userId: string): SyncMethod | undefined {
    return secondaries.get(userId)?.method;
}

const roomWaiters = new Map<string, Array<() => void>>();

/**
 * The background client of an account once it has a room it's in, waiting (up to `timeoutMs`)
 * for its sync to get there: e.g. just after the user chose it to send in that room.
 */
export async function waitForSecondaryRoom(
    userId: string,
    roomId: string,
    timeoutMs = 30_000,
): Promise<MatrixClient | undefined> {
    const ready = (): MatrixClient | undefined => {
        const client = secondaries.get(userId)?.client;
        return client?.getRoom(roomId)?.getMyMembership() === KnownMembership.Join ? client : undefined;
    };
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const client = ready();
        if (client) return client;
        const key = `${userId} ${roomId}`;
        await new Promise<void>((resolve) => {
            const done = (): void => {
                clearTimeout(timer);
                roomWaiters.set(
                    key,
                    (roomWaiters.get(key) ?? []).filter((w) => w !== done),
                );
                resolve();
            };
            // Checked again every second as well, for a client that started meanwhile.
            const timer = setTimeout(done, 1000);
            roomWaiters.set(key, [...(roomWaiters.get(key) ?? []), done]);
        });
    }
    return ready();
}
