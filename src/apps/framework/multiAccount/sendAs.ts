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
 *
 * Haven never switches account by itself: when a room's sender may not send there, its composer
 * says so, and offers to choose another account that may (OtherAccountLink).
 *
 * Social's composers with a "Post to" picker choose the account for that post alone (holdSender).
 */

import {
    ClientEvent,
    EventType,
    M_POLL_START,
    createClient,
    type MatrixClient,
    type MatrixEvent,
    type Room,
} from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { MULTI_ACCOUNT_LAB, listAccounts, loadAccountCredentials, type StoredAccount } from "./accounts";
import { getBorrowedRoomOwner } from "./borrowedRooms";
import { isSocialPostEventType } from "../../social/utils/room-classifier";
import { SOCIAL_CHAT_KEY, mayUserSend } from "../../social/utils/socialChat";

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

/**
 * Whether the user can choose to post as an account: any they've added. Unlike the background work
 * above, this doesn't need its Secondary Sync on: only the room posted to is synced (requestRoom).
 */
export function canPostAs(primary: MatrixClient, userId: string): boolean {
    if (userId === primary.getUserId()) return true;
    return !!SettingsStore.getValue(MULTI_ACCOUNT_LAB) && listAccounts().some((a) => a.userId === userId);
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

// ---------------------------------------------------------------------------------------------
// Who may send
// ---------------------------------------------------------------------------------------------

/**
 * Why `account` can't be chosen to send in a room, or undefined if it can (the composer's account
 * button greys it out). The primary can always be chosen in a room it's in, to go back to it.
 */
export function whyCantSendAs(
    primary: MatrixClient,
    room: Room,
    account: StoredAccount,
    canSend: (userId: string) => boolean = (userId) => mayAccountSend(room, userId),
    action = "send messages",
): string | undefined {
    const isPrimary = account.userId === primary.getUserId();
    if (!isPrimary && !isAccountEnabled(account)) return `Secondary Sync is off for ${account.userId}`;
    const inRoom = isAccountInRoom(primary, account.userId, room.roomId);
    if (inRoom === false) return `${account.userId} is not in room`;
    if (inRoom === undefined && !isPrimary) return `Checking whether ${account.userId} is in room…`;
    return isPrimary || canSend(account.userId) ? undefined : `${account.userId} can't ${action} here`;
}

/**
 * Why a message typed with `account`'s shortcut can't be sent in a room, or undefined if it can.
 * Unlike choosing from the menu, it waits to find out whether the account is in the room, and
 * the primary must also be allowed to send.
 */
export async function whyCantSendWithShortcut(
    primary: MatrixClient,
    room: Room,
    account: StoredAccount,
): Promise<string | undefined> {
    if (account.userId !== primary.getUserId() && isAccountInRoom(primary, account.userId, room.roomId) === undefined) {
        await refreshJoinedRooms(account, true);
    }
    const reason = whyCantSendAs(primary, room, account);
    if (reason) return reason.endsWith("…") ? `Couldn't find out whether ${account.userId} is in room` : reason;
    if (account.userId === primary.getUserId() && !mayAccountSend(room, account.userId)) {
        return `${account.userId} can't send messages here`;
    }
    return undefined;
}

/** Whether an account that's in a room may send messages there. */
export function mayAccountSend(room: Room, userId: string): boolean {
    const type = room.hasEncryptionStateEvent() ? EventType.RoomMessageEncrypted : EventType.RoomMessage;
    return room.getMyMembership() === KnownMembership.Join && mayUserSend(room, type, userId);
}

/** Whether the account that sends in a room may: room.maySendMessage(), which only asks for the room's own. */
export function maySenderSend(primary: MatrixClient, room: Room): boolean {
    const sender = getSender(primary, room.roomId);
    return sender === defaultSender(primary, room.roomId) ? room.maySendMessage() : mayAccountSend(room, sender);
}

/** One of the user's accounts in a room, other than the one that sends there, that `canSend`. */
export function findOtherSender(
    primary: MatrixClient,
    room: Room,
    canSend: (userId: string) => boolean,
): string | undefined {
    const sender = getSender(primary, room.roomId);
    return listAccounts()
        .map((account) => account.userId)
        .find(
            (userId) =>
                userId !== sender &&
                isOwnAccount(primary, userId) &&
                isAccountInRoom(primary, userId, room.roomId) === true &&
                canSend(userId),
        );
}

// ---------------------------------------------------------------------------------------------
// Posts as an account chosen for that post
// ---------------------------------------------------------------------------------------------

const holds: Array<{ roomId: string; userId: string }> = [];

/**
 * Has posts in a profile or group go out as `userId`, whoever sends there otherwise, until the
 * returned function is called. The latest one wins.
 */
export function holdSender(roomId: string, userId: string): () => void {
    const hold = { roomId, userId };
    holds.push(hold);
    return () => {
        const i = holds.indexOf(hold);
        if (i !== -1) holds.splice(i, 1);
    };
}

/** The account a post in a room goes out as. */
export function getPostSender(primary: MatrixClient, roomId: string): string {
    const hold = holds.filter((h) => h.roomId === roomId).at(-1);
    return hold && canPostAs(primary, hold.userId) ? hold.userId : getSender(primary, roomId);
}

/** Whether a send (its arguments after the room ID) is a post, not chat, a reply, a reaction or an edit. */
function isPost(method: string, args: unknown[]): boolean {
    if (method === "sendTyping") return false;
    // In a thread
    if (typeof args[0] === "string" && args[0].startsWith("$")) return false;
    if (method === "sendEvent") {
        const type = args.find((arg) => typeof arg === "string") ?? "";
        const isMessage =
            type === EventType.RoomMessage ||
            type === EventType.Sticker ||
            isSocialPostEventType(type) ||
            M_POLL_START.matches(type);
        if (!isMessage) return false;
    }
    const content = args.find((arg) => typeof arg === "object" && arg !== null) as Record<string, unknown> | undefined;
    return !content?.["m.relates_to"] && content?.[SOCIAL_CHAT_KEY] !== true;
}

const messageHolds: Array<{ roomId: string; userId: string }> = [];

/**
 * Has every send in a room go out as `userId` until the returned function is called: a message
 * typed with an account's shortcut (shortcuts.ts). Sends read their account when they start, so
 * the hold only needs to last while the send is called.
 */
export function holdMessageSender(roomId: string, userId: string): () => void {
    const hold = { roomId, userId };
    messageHolds.push(hold);
    return () => {
        const i = messageHolds.indexOf(hold);
        if (i !== -1) messageHolds.splice(i, 1);
    };
}

/** Calls `send`, with every send it starts in a room going out as `userId` (holdMessageSender). */
export function sendAs<T>(roomId: string, userId: string, send: () => T): T {
    const release = holdMessageSender(roomId, userId);
    try {
        return send();
    } finally {
        release();
    }
}

/** The account a send goes out as. `args` are the send method's arguments after the room ID. */
export function getSenderFor(primary: MatrixClient, roomId: string, method: string, args: unknown[]): string {
    const held = messageHolds.filter((h) => h.roomId === roomId).at(-1);
    if (held) return held.userId;
    return isPost(method, args) ? getPostSender(primary, roomId) : getSender(primary, roomId);
}

// ---------------------------------------------------------------------------------------------
// The account that manages a room (Room Settings' account selector)
// ---------------------------------------------------------------------------------------------

const managers: Array<{ roomId: string; userId: string }> = [];

/**
 * Has a room's settings changes (state events, invites, kicks and bans, addresses, publishing) go
 * out as `userId`, and its permission checks answer for it, until the returned function is called.
 */
export function holdManager(roomId: string, userId: string): () => void {
    const hold = { roomId, userId };
    managers.push(hold);
    changed();
    return () => {
        const i = managers.indexOf(hold);
        if (i !== -1) managers.splice(i, 1);
        changed();
    };
}

/** The account chosen to manage a room, if one is (holdManager). */
export function getManager(roomId: string): string | undefined {
    return managers.filter((m) => m.roomId === roomId).at(-1)?.userId;
}

/** The account managing some room, when exactly one room has one (for calls that don't name the room). */
export function getOnlyManager(): string | undefined {
    const users = new Set(managers.map((m) => m.userId));
    return users.size === 1 ? [...users][0] : undefined;
}

/** The user's accounts that are in a room and can act there, the room's own account first. */
export function accountsInRoom(primary: MatrixClient, roomId: string): string[] {
    const first = defaultSender(primary, roomId);
    const others = listAccounts()
        .map((account) => account.userId)
        .filter(
            (userId) =>
                userId !== first &&
                (userId === primary.getUserId() || canPostAs(primary, userId)) &&
                isAccountInRoom(primary, userId, roomId) === true,
        );
    return [first, ...others];
}

/** Watches the primary's remembered choices (from this device or another). */
export function watchSendAs(primary: MatrixClient): () => void {
    const onAccountData = (event: MatrixEvent): void => {
        if (event.getType() === SEND_AS_EVENT_TYPE) changed();
    };
    primary.on(ClientEvent.AccountData, onAccountData);
    return () => primary.off(ClientEvent.AccountData, onAccountData);
}
