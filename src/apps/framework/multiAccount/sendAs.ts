/*
 * Haven apps framework - multiple accounts: which account sends in each room (the composer's
 * account button).
 *
 * The default is the account the room is from: the account that's in a room borrowed with
 * Secondary Sync, and otherwise the primary. A different choice is remembered for the room in the
 * primary account's account data (software.haven.send_as, { [roomId]: userId }), so it follows the
 * user to their other devices; choosing the default again forgets it. A remembered account that's
 * since been removed, turned off, or isn't in the room any more falls back to the default, and the
 * entry is kept.
 */

import { ClientEvent, createClient, type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { MULTI_ACCOUNT_LAB, listAccounts, loadAccountCredentials, type StoredAccount } from "./accounts";
import { getBorrowedRoomOwner } from "./borrowedRooms";

export const SEND_AS_EVENT_TYPE = "software.haven.send_as";

declare module "matrix-js-sdk/src/types" {
    interface AccountDataEvents {
        [SEND_AS_EVENT_TYPE]: Record<string, string>;
    }
}

const listeners = new Set<() => void>();
function changed(): void {
    listeners.forEach((l) => l());
}

/** Calls `listener` when a room's sender, or what the accounts are in, may have changed. */
export function onSendAsChanged(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** The remembered choices, { [roomId]: userId }. */
export function getSendAsMap(primary: MatrixClient): Record<string, string> {
    const content = primary.getAccountData(SEND_AS_EVENT_TYPE)?.getContent();
    return content && typeof content === "object" ? (content as Record<string, string>) : {};
}

/** Whether Haven may act as `account` in the background (the lab is on and its Secondary Sync is). */
export function isAccountEnabled(account: StoredAccount | undefined): boolean {
    return !!account?.secondaryEnabled && !!SettingsStore.getValue(MULTI_ACCOUNT_LAB);
}

/** The user's own accounts that Haven acts as: the primary, and the turned-on others. */
export function isOwnAccount(primary: MatrixClient, userId: string | undefined): boolean {
    if (!userId) return false;
    if (userId === primary.getUserId()) return true;
    return isAccountEnabled(listAccounts().find((a) => a.userId === userId));
}

// ---------------------------------------------------------------------------------------------
// Which rooms the other accounts are in (GET /joined_rooms), for greying out the accounts that
// aren't in a room. Only asked of accounts that are turned on.
// ---------------------------------------------------------------------------------------------

const JOINED_ROOMS_MAX_AGE_MS = 5 * 60 * 1000;
const joinedRooms = new Map<string, { rooms: Set<string>; fetchedAt: number }>();
const fetching = new Map<string, Promise<void>>();

/** Refreshes an account's joined rooms if they're old or unknown. */
export function refreshJoinedRooms(account: StoredAccount, force = false): Promise<void> {
    if (!isAccountEnabled(account) || !account.hsUrl) return Promise.resolve();
    const known = joinedRooms.get(account.userId);
    if (!force && known && Date.now() - known.fetchedAt < JOINED_ROOMS_MAX_AGE_MS) return Promise.resolve();
    const inFlight = fetching.get(account.userId);
    if (inFlight) return inFlight;
    const fetch = (async (): Promise<void> => {
        const credentials = await loadAccountCredentials(account);
        if (!credentials) return;
        const client = createClient({ baseUrl: account.hsUrl!, accessToken: credentials.accessToken });
        const { joined_rooms: rooms } = await client.getJoinedRooms();
        joinedRooms.set(account.userId, { rooms: new Set(rooms), fetchedAt: Date.now() });
        changed();
    })()
        .catch((e) => logger.warn(`Couldn't list the rooms of ${account.userId}`, e))
        .finally(() => fetching.delete(account.userId));
    fetching.set(account.userId, fetch);
    return fetch;
}

/** Whether an account is in a room, as far as Haven knows (undefined: not known yet). */
export function isAccountInRoom(primary: MatrixClient, userId: string, roomId: string): boolean | undefined {
    if (userId === primary.getUserId()) {
        return primary.store.getRoom(roomId)?.getMyMembership() === KnownMembership.Join;
    }
    if (getBorrowedRoomOwner(roomId)?.getUserId() === userId) return true;
    // The room's member list, when it has the account in it.
    const member = primary.getRoom(roomId)?.getMember(userId);
    if (member?.membership === KnownMembership.Join) return true;
    return joinedRooms.get(userId)?.rooms.has(roomId);
}

// ---------------------------------------------------------------------------------------------
// The sender of a room
// ---------------------------------------------------------------------------------------------

/** The account that sends in a room unless the user chose another: the room's own account. */
export function defaultSender(primary: MatrixClient, roomId: string): string {
    return getBorrowedRoomOwner(roomId)?.getUserId() ?? primary.getSafeUserId();
}

/** The account that sends in a room: the remembered choice if it can, otherwise the default. */
export function getSender(primary: MatrixClient, roomId: string): string {
    const chosen = getSendAsMap(primary)[roomId];
    if (chosen && chosen !== primary.getUserId()) {
        const account = listAccounts().find((a) => a.userId === chosen);
        if (isAccountEnabled(account) && isAccountInRoom(primary, chosen, roomId) !== false) return chosen;
    } else if (chosen) {
        // The primary, chosen over a borrowed room's own account: only if it's in the room.
        if (isAccountInRoom(primary, chosen, roomId)) return chosen;
    }
    return defaultSender(primary, roomId);
}

/** Chooses the account that sends in a room. Choosing its default forgets the choice. */
export async function setSender(primary: MatrixClient, roomId: string, userId: string): Promise<void> {
    const map = { ...getSendAsMap(primary) };
    if (userId === defaultSender(primary, roomId)) delete map[roomId];
    else map[roomId] = userId;
    await primary.setAccountData(SEND_AS_EVENT_TYPE, map);
}

/** Watches the primary's remembered choices (from this device or another). */
export function watchSendAs(primary: MatrixClient): () => void {
    const onAccountData = (event: MatrixEvent): void => {
        if (event.getType() === SEND_AS_EVENT_TYPE) changed();
    };
    primary.on(ClientEvent.AccountData, onAccountData);
    return () => primary.off(ClientEvent.AccountData, onAccountData);
}
