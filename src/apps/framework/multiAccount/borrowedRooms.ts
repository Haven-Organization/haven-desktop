/*
 * Haven apps framework - multiple accounts: rooms "borrowed" from other accounts (Secondary Sync).
 *
 * A borrowed room is a Room synced by another account's background client (secondarySync.ts) and
 * shown as if it were one of the primary's: the primary client's getRoom/getRooms/getVisibleRooms
 * return it, its events are re-emitted on the primary client (so the room list, notifications and
 * stores see them), and the primary client's room-specific methods (pagination, receipts, typing,
 * sending, ...) are sent through the account that's in the room.
 *
 * The primary's own sync never sees borrowed rooms: it reads and writes client.store directly,
 * which they're never put in. When the primary joins (or is invited to) a borrowed room, its own
 * copy takes over and the borrowed one is dropped.
 */

import {
    ClientEvent,
    EventStatus,
    MatrixError,
    type TimelineEvents,
    EventTimeline,
    EventTimelineSet,
    MatrixEvent,
    Room,
    RoomEvent,
    RoomMemberEvent,
    RoomStateEvent,
    type MatrixClient,
    type RoomMember,
} from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";
import { TypedReEmitter } from "matrix-js-sdk/src/ReEmitter";
import { RoomState } from "matrix-js-sdk/src/models/room-state";

import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { canPostAs, defaultSender, getManager, getOnlyManager, getSender, getSenderFor, isOwnAccount } from "./sendAs";
import { getSecondaryClient, requestRoom, waitForSecondaryRoom } from "./secondarySync";

interface Borrowed {
    room: Room;
    owner: MatrixClient;
    reEmitter: TypedReEmitter<any, any>;
    onNewMember: (event: MatrixEvent, state: unknown, member: RoomMember) => void;
    /** Whether the room's events are being re-emitted on the primary client. */
    emitting: boolean;
}

const ROOM_EVENTS = [
    RoomEvent.Name,
    RoomEvent.Redaction,
    RoomEvent.RedactionCancelled,
    RoomEvent.Receipt,
    RoomEvent.Tags,
    RoomEvent.LocalEchoUpdated,
    RoomEvent.AccountData,
    RoomEvent.MyMembership,
    RoomEvent.Timeline,
    RoomEvent.TimelineReset,
    RoomStateEvent.Events,
    RoomStateEvent.Members,
    RoomStateEvent.NewMember,
    RoomStateEvent.Update,
] as const;
const MEMBER_EVENTS = [
    RoomMemberEvent.Name,
    RoomMemberEvent.Typing,
    RoomMemberEvent.PowerLevel,
    RoomMemberEvent.Membership,
] as const;

/**
 * The primary client's methods that act on one room. The room is found from the first argument: a
 * room ID, Room, EventTimelineSet, EventTimeline or MatrixEvent.
 *
 * Reading, receipts and room management: through the account the room is from (the account in a
 * borrowed room, otherwise the primary).
 */
const ROOM_METHODS = [
    "getEventTimeline",
    "getLatestTimeline",
    "getThreadTimeline",
    "paginateEventTimeline",
    "scrollback",
    "createMessagesRequest",
    "createThreadListMessagesRequest",
    "relations",
    "fetchRelations",
    "fetchRoomEvent",
    "decryptEventIfNeeded",
    "sendStateEvent",
    "resendEvent",
    "cancelPendingEvent",
    "sendReceipt",
    "sendReadReceipt",
    "setRoomReadMarkers",
    "leave",
    "forget",
    "invite",
    "kick",
    "ban",
    "setRoomTag",
    "deleteRoomTag",
    "setRoomAccountData",
    "getJoinedRoomMembers",
    "getStateEvent",
    "getRoomUpgradeHistory",
] as const;

/**
 * Messages, reactions and typing: as the account chosen to send in the room (sendAs.ts), except
 * that an edit goes through whichever of the user's accounts sent the original.
 */
const SEND_METHODS = [
    "sendEvent",
    "sendMessage",
    "sendTextMessage",
    "sendHtmlMessage",
    "sendNotice",
    "sendEmoteMessage",
    "sendImageMessage",
    "sendStickerMessage",
    "sendTyping",
] as const;

/**
 * The send methods above that put the message in the room straight away, marked as sending
 * (a local echo). In the primary's own rooms, the primary still does that for another account's
 * messages, and only the request itself goes through that account (sendWithEchoAs).
 */
const ECHO_METHODS: ReadonlySet<string> = new Set(SEND_METHODS.filter((method) => method !== "sendTyping"));

/**
 * Managing a room, as the account chosen in Room Settings while it's open (sendAs.holdManager),
 * otherwise as above. Each with where its room ID is: an argument index, or none (deleteAlias,
 * which goes as the only account managing a room, if there's one).
 */
const MANAGE_METHODS: Record<string, number | null> = {
    sendStateEvent: 0,
    invite: 0,
    kick: 0,
    ban: 0,
    unban: 0,
    getLocalAliases: 0,
    createAlias: 1,
    deleteAlias: null,
    setRoomDirectoryVisibility: 0,
    getRoomDirectoryVisibility: 0,
};

let primary: MatrixClient | null = null;
const borrowed = new Map<string, Borrowed>();
const listeners = new Set<() => void>();

function roomIdOf(arg: unknown): string | undefined {
    if (typeof arg === "string") return arg;
    if (arg instanceof Room) return arg.roomId;
    if (arg instanceof EventTimelineSet) return arg.room?.roomId;
    if (arg instanceof EventTimeline) return arg.getRoomId() ?? undefined;
    if (arg instanceof MatrixEvent) return arg.getRoomId();
    return undefined;
}

/** Whether the primary's own copy of a room (if any) is one it's in, so it wins over a borrowed one. */
function primaryHasRoom(client: MatrixClient, roomId: string): boolean {
    const membership = client.store.getRoom(roomId)?.getMyMembership();
    return membership === KnownMembership.Join || membership === KnownMembership.Invite;
}

/** The borrowed room with this ID, if the primary isn't in it itself. */
export function getBorrowedRoom(roomId: string): Room | undefined {
    if (!primary || primaryHasRoom(primary, roomId)) return undefined;
    return borrowed.get(roomId)?.room;
}

/** The client of the account a borrowed room comes from, or undefined for any other room. */
export function getBorrowedRoomOwner(roomId: string): MatrixClient | undefined {
    return getBorrowedRoom(roomId) ? borrowed.get(roomId)!.owner : undefined;
}

/** The borrowed room with this ID or (canonical or alternative) address, if the primary isn't in it itself. */
export function findBorrowedRoom(roomIdOrAlias: string): Room | undefined {
    if (!roomIdOrAlias.startsWith("#")) return getBorrowedRoom(roomIdOrAlias);
    for (const [roomId, { room }] of borrowed) {
        const aliases = [room.getCanonicalAlias(), ...room.getAltAliases()];
        if (aliases.includes(roomIdOrAlias)) return getBorrowedRoom(roomId);
    }
    return undefined;
}

/** Whether any rooms are borrowed. */
export function hasBorrowedRooms(): boolean {
    return borrowed.size > 0;
}

/**
 * Who the user is in a room: the account a borrowed room comes from, or `primaryUserId` in any other.
 * Receipts and "sent by me" in a room go by this.
 */
export function ownUserIdIn(roomId: string | undefined, primaryUserId: string): string {
    return (roomId && getBorrowedRoomOwner(roomId)?.getUserId()) || primaryUserId;
}

/** Calls `listener` whenever rooms are borrowed or dropped. Returns the unsubscribe function. */
export function onBorrowedRoomsChanged(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Tells the stores (the room list above all) that a room joined or left the primary's rooms. */
function announceMembership(room: Room, membership: string, oldMembership: string): void {
    // Not synchronous: queued like the client's own membership actions (MatrixActionCreators),
    // so it's handled in order with them.
    defaultDispatcher.dispatch({ action: "MatrixActions.Room.myMembership", room, membership, oldMembership });
}

/** Re-emits a borrowed room's events on the primary client. */
function startEmitting(b: Borrowed): void {
    if (b.emitting) return;
    b.emitting = true;
    b.reEmitter.reEmit(b.room, [...ROOM_EVENTS]);
    for (const member of b.room.currentState.getMembers()) b.reEmitter.reEmit(member, [...MEMBER_EVENTS]);
    b.room.on(RoomStateEvent.NewMember, b.onNewMember);
}

/** Stops that, once the primary has its own copy: otherwise every event would arrive twice. */
function stopEmitting(b: Borrowed): void {
    if (!b.emitting) return;
    b.emitting = false;
    b.reEmitter.stopReEmitting(b.room, [...ROOM_EVENTS]);
    for (const member of b.room.currentState.getMembers()) b.reEmitter.stopReEmitting(member, [...MEMBER_EVENTS]);
    b.room.off(RoomStateEvent.NewMember, b.onNewMember);
}

/** Sets up the primary client (once per client) so it shows and routes borrowed rooms. */
export function installBorrowedRooms(client: MatrixClient): void {
    if (primary === client) return;
    primary = client;
    borrowed.clear();

    const getRoom = client.getRoom.bind(client);
    client.getRoom = (roomId) => (roomId && getBorrowedRoom(roomId)) || getRoom(roomId);

    const withBorrowed = (rooms: Room[]): Room[] => {
        if (!borrowed.size) return rooms;
        const shown = [...borrowed.values()].map((b) => b.room).filter((r) => !primaryHasRoom(client, r.roomId));
        const shownIds = new Set(shown.map((r) => r.roomId));
        return [...rooms.filter((r) => !shownIds.has(r.roomId)), ...shown];
    };
    const getRooms = client.getRooms.bind(client);
    client.getRooms = () => withBorrowed(getRooms());
    const getVisibleRooms = client.getVisibleRooms.bind(client);
    client.getVisibleRooms = (msc3946) => withBorrowed(getVisibleRooms(msc3946));

    const anyClient = client as unknown as Record<string, (...args: unknown[]) => unknown>;
    const call = (target: MatrixClient, method: string, args: unknown[]): unknown =>
        target === client
            ? originals[method].apply(client, args)
            : (target as unknown as Record<string, (...a: unknown[]) => unknown>)[method](...args);
    const originals: Record<string, (...args: unknown[]) => unknown> = {};

    for (const method of ROOM_METHODS) {
        const original = anyClient[method];
        if (typeof original !== "function") continue;
        originals[method] = original;
        anyClient[method] = function (this: unknown, ...args: unknown[]) {
            const roomId = roomIdOf(args[0]);
            const owner = roomId ? getBorrowedRoomOwner(roomId) : undefined;
            return call(owner ?? client, method, args);
        };
    }

    for (const [method, roomIdArg] of Object.entries(MANAGE_METHODS)) {
        const routed = anyClient[method];
        if (typeof routed !== "function") continue;
        originals[method] ??= routed;
        anyClient[method] = function (this: unknown, ...args: unknown[]) {
            const roomId = roomIdArg === null ? undefined : roomIdOf(args[roomIdArg]);
            const manager = roomIdArg === null ? getOnlyManager() : roomId && getManager(roomId);
            if (!manager) return routed.apply(client, args);
            const ready = clientIfReady(client, manager, roomId ?? "");
            if (ready || !roomId) return call(ready ?? getSecondaryClient(manager) ?? client, method, args);
            return clientFor(client, manager, roomId).then((target) => call(target, method, args));
        };
    }

    for (const method of SEND_METHODS) {
        const original = anyClient[method];
        if (typeof original !== "function") continue;
        originals[method] = original;
        anyClient[method] = function (this: unknown, ...args: unknown[]) {
            const roomId = roomIdOf(args[0]);
            // Already decided, by the send method that called this one (sendMessage calls sendEvent).
            if (!roomId || echoSender) return original.apply(client, args);
            const userId =
                editedEventSender(client, roomId, args) ?? getSenderFor(client, roomId, method, args.slice(1));
            // Another account's message in the primary's own room: shown at once like the primary's.
            if (userId !== client.getUserId() && ECHO_METHODS.has(method) && primaryHasRoom(client, roomId)) {
                echoSender = userId;
                try {
                    return original.apply(client, args);
                } finally {
                    echoSender = undefined;
                }
            }
            const ready = clientIfReady(client, userId, roomId);
            if (ready) return call(ready, method, args);
            // Typing isn't worth waiting for.
            if (method === "sendTyping") return Promise.resolve({});
            return clientFor(client, userId, roomId).then((target) => call(target, method, args));
        };
    }

    // The request for a local echo (and Retry on a message that failed): through the account it's
    // from. The SDK made the echo as the primary and added it to the room just before this.
    const encryptAndSendEvent = anyClient.encryptAndSendEvent;
    originals.encryptAndSendEvent = encryptAndSendEvent;
    anyClient.encryptAndSendEvent = function (this: unknown, ...args: unknown[]) {
        const [room, event, delayOrQuery] = args as [Room | null, MatrixEvent, unknown];
        // Retry has no sender decided: the echo's, if it's one of the user's other accounts.
        const sender = event.getSender();
        const retryAs = sender && sender !== client.getUserId() && canPostAs(client, sender) ? sender : undefined;
        const userId = echoSender ?? retryAs;
        // Not for delayed events (a number), which make no echo.
        if (!room || !userId || typeof delayOrQuery === "number") return encryptAndSendEvent.apply(client, args);
        return sendWithEchoAs(client, room, event, userId);
    };
    patchRemoteEchoMatching();

    // Removing an event (a message, a reaction): through whichever of the user's accounts sent
    // it, otherwise (moderation) the first of moderatorsIn that may remove it.
    const redactEvent = anyClient.redactEvent;
    originals.redactEvent = redactEvent;
    anyClient.redactEvent = function (this: unknown, ...args: unknown[]) {
        const roomId = roomIdOf(args[0]);
        if (!roomId) return redactEvent.apply(client, args);
        const eventId = typeof args[1] === "string" && args[1].startsWith("$") ? args[1] : args[2];
        const room = client.getRoom(roomId);
        const event = typeof eventId === "string" ? room?.findEventById(eventId) : undefined;
        const sender = event?.getSender();
        const userId =
            sender && isOwnAccount(client, sender)
                ? sender
                : (moderatorsIn(client, roomId).find(
                      (id) => !event || !room || mayRedactAs(room.currentState, event, id),
                  ) ?? defaultSender(client, roomId));
        const ready = clientIfReady(client, userId, roomId);
        if (ready) return call(ready, "redactEvent", args);
        return clientFor(client, userId, roomId).then((target) => call(target, "redactEvent", args));
    };

    // Reporting an event or a room: as the account that sends in the room (the composer's).
    for (const method of ["reportEvent", "reportRoom"]) {
        const report = anyClient[method];
        if (typeof report !== "function") continue;
        originals[method] = report;
        anyClient[method] = function (this: unknown, ...args: unknown[]) {
            const roomId = roomIdOf(args[0]);
            if (!roomId) return report.apply(client, args);
            const userId = getSender(client, roomId);
            const ready = clientIfReady(client, userId, roomId);
            if (ready) return call(ready, method, args);
            return clientFor(client, userId, roomId).then((target) => call(target, method, args));
        };
    }

    patchRedactionPermission();
    patchStatePermission();

    // Encryption questions about a borrowed room are for the account that's in it.
    const crypto = client.getCrypto();
    if (crypto) {
        const isEncryptionEnabledInRoom = crypto.isEncryptionEnabledInRoom.bind(crypto);
        crypto.isEncryptionEnabledInRoom = async (roomId) => {
            const owner = getBorrowedRoomOwner(roomId)?.getCrypto();
            return owner ? owner.isEncryptionEnabledInRoom(roomId) : isEncryptionEnabledInRoom(roomId);
        };
        const getEncryptionInfoForEvent = crypto.getEncryptionInfoForEvent.bind(crypto);
        crypto.getEncryptionInfoForEvent = async (event) => {
            const owner = getBorrowedRoomOwner(event.getRoomId() ?? "")?.getCrypto();
            return owner ? owner.getEncryptionInfoForEvent(event) : getEncryptionInfoForEvent(event);
        };
    }

    // The primary joining (or being invited to) a borrowed room: its own copy takes over. This
    // runs before the stores hear of the primary's copy, so the borrowed one is gone by then.
    // Leaving it again brings the borrowed one back, after the primary's copy has gone.
    //
    // A copy that's new to the primary isn't in its store yet here (the SDK stores it and then
    // emits ClientEvent.Room), so getRoom still returns the borrowed one: our listeners are told on
    // ClientEvent.Room instead. A copy it already had (a room it left before) gets no such event
    // from the SDK, so it's emitted here, for the open room view to switch to that copy.
    client.prependListener(RoomEvent.MyMembership, (room, membership, prevMembership) => {
        const b = borrowed.get(room.roomId);
        if (!b || b.room === room) return;
        const isIn = (m?: string): boolean => m === KnownMembership.Join || m === KnownMembership.Invite;
        if (isIn(membership) && !isIn(prevMembership)) {
            stopEmitting(b);
            announceMembership(b.room, KnownMembership.Leave, KnownMembership.Join);
            if (client.store.getRoom(room.roomId) === room) {
                setTimeout(() => {
                    if (primary === client) client.emit(ClientEvent.Room, room);
                }, 0);
            }
        } else if (!isIn(membership) && isIn(prevMembership)) {
            setTimeout(() => {
                if (borrowed.get(room.roomId) === b && !primaryHasRoom(client, room.roomId)) {
                    startEmitting(b);
                    announceMembership(b.room, KnownMembership.Join, KnownMembership.Leave);
                    listeners.forEach((l) => l());
                }
            }, 0);
        }
    });
    client.on(ClientEvent.Room, (room) => {
        const b = borrowed.get(room.roomId);
        if (b && b.room !== room) listeners.forEach((l) => l());
    });
}

/** Shows `room` (synced by `owner`) among the primary's rooms. */
export function borrowRoom(room: Room, owner: MatrixClient): void {
    if (!primary || borrowed.get(room.roomId)?.room === room) return;
    if (borrowed.has(room.roomId)) returnRoom(room.roomId);

    const reEmitter = new TypedReEmitter<any, any>(primary);
    const onNewMember = (_event: MatrixEvent, _state: unknown, member: RoomMember): void =>
        reEmitter.reEmit(member, [...MEMBER_EVENTS]);
    const b: Borrowed = { room, owner, reEmitter, onNewMember, emitting: false };
    borrowed.set(room.roomId, b);

    if (!primaryHasRoom(primary, room.roomId)) {
        startEmitting(b);
        primary.emit(ClientEvent.Room, room);
        announceMembership(room, KnownMembership.Join, KnownMembership.Leave);
    }
    listeners.forEach((l) => l());
}

/** Stops showing a borrowed room (only if it's `owner`'s, when given). */
export function returnRoom(roomId: string, owner?: MatrixClient): void {
    const b = borrowed.get(roomId);
    if (!b || (owner && b.owner !== owner)) return;
    const shown = primary && !primaryHasRoom(primary, roomId);
    stopEmitting(b);
    borrowed.delete(roomId);
    if (shown) {
        announceMembership(b.room, KnownMembership.Leave, KnownMembership.Join);
        primary!.emit(ClientEvent.DeleteRoom, roomId);
        // The space store recounts its rooms on this (getRooms no longer has it).
        primary!.emit(ClientEvent.Room, b.room);
    }
    listeners.forEach((l) => l());
}

/** Stops showing every room borrowed from `owner`. */
export function returnRoomsOf(owner: MatrixClient): void {
    for (const [roomId, b] of [...borrowed]) if (b.owner === owner) returnRoom(roomId);
}

/** For an edit (m.replace) among a send's arguments: the sender of the original, if it's one of ours. */
function editedEventSender(client: MatrixClient, roomId: string, args: unknown[]): string | undefined {
    for (const arg of args) {
        const relation = (arg as { "m.relates_to"?: { rel_type?: string; event_id?: string } } | null)?.[
            "m.relates_to"
        ];
        if (relation?.rel_type === "m.replace" && relation.event_id) {
            const sender = client.getRoom(roomId)?.findEventById(relation.event_id)?.getSender();
            return sender && isOwnAccount(client, sender) ? sender : undefined;
        }
    }
    return undefined;
}

/** The client that acts as `userId` in a room, if it can right now. */
function clientIfReady(primaryClient: MatrixClient, userId: string, roomId: string): MatrixClient | undefined {
    if (userId === primaryClient.getUserId()) return primaryClient;
    const owner = getBorrowedRoomOwner(roomId);
    if (owner?.getUserId() === userId) return owner;
    const secondary = getSecondaryClient(userId);
    return secondary?.getRoom(roomId)?.getMyMembership() === KnownMembership.Join ? secondary : undefined;
}

/** The account a send method that makes a local echo is sending as, while it's called. */
let echoSender: string | undefined;

/**
 * Sends a local echo the primary made, as `userId`: the echo shows that account as its sender,
 * and goes from sending to sent (or failed, with Retry) like any of the primary's own.
 */
async function sendWithEchoAs(
    primaryClient: MatrixClient,
    room: Room,
    event: MatrixEvent,
    userId: string,
): Promise<{ event_id: string }> {
    if (event.getSender() !== userId) {
        // Before anything renders it: the room only told its listeners so far.
        event.event.sender = userId;
        if ("user_id" in event.event) (event.event as { user_id?: string }).user_id = userId;
        // Cleared first: the SDK keeps a sender (the primary's member, avatar and all) that's
        // already in the room.
        event.sender = null;
        EventTimeline.setEventMetadata(event, room.getLiveTimeline().getState(EventTimeline.FORWARDS)!, false);
    }
    if (event.status === EventStatus.NOT_SENT) room.updatePendingEvent(event, EventStatus.SENDING);
    try {
        const target = await clientFor(primaryClient, userId, room.roomId);
        // The thread relation (and anything else the primary added) is in the content already.
        const response = await target.sendEvent(
            room.roomId,
            null,
            event.getType() as keyof TimelineEvents,
            event.getContent() as TimelineEvents[keyof TimelineEvents],
            event.getTxnId(),
        );
        if (event.status !== EventStatus.CANCELLED) room.updatePendingEvent(event, EventStatus.SENT, response.event_id);
        return response;
    } catch (e) {
        logger.warn(`Couldn't send ${event.getType()} as ${userId} in ${room.roomId}`, e);
        if (event.status !== EventStatus.CANCELLED) {
            event.error = e instanceof MatrixError ? e : null;
            room.updatePendingEvent(event, EventStatus.NOT_SENT);
        }
        throw e;
    }
}

let remoteEchoMatching = false;

/**
 * Has rooms match the remote echo of a local echo from another account, which arrives without its
 * transaction ID (only the device that sent it gets that), by its event ID. The SDK only does
 * this for the primary's own events; without it, the message would show twice.
 */
function patchRemoteEchoMatching(): void {
    if (remoteEchoMatching) return;
    remoteEchoMatching = true;
    const proto = Room.prototype as unknown as {
        processLiveEvent(this: RoomInternals, event: MatrixEvent): void;
    };
    // Private in Room's types.
    type RoomInternals = { txnToEvent: Map<string, MatrixEvent>; myUserId: string };
    const processLiveEvent = proto.processLiveEvent;
    proto.processLiveEvent = function (this: RoomInternals, event: MatrixEvent): void {
        processLiveEvent.call(this, event);
        if (event.getUnsigned().transaction_id || event.getSender() === this.myUserId) return;
        for (const [txnId, local] of this.txnToEvent) {
            if (local.getId() === event.getId() && local.getSender() === event.getSender()) {
                event.setUnsigned({ ...event.getUnsigned(), transaction_id: txnId });
                break;
            }
        }
    };
}

/** The client that acts as `userId` in a room, waiting for its sync to reach the room if needed. */
async function clientFor(primaryClient: MatrixClient, userId: string, roomId: string): Promise<MatrixClient> {
    const ready = clientIfReady(primaryClient, userId, roomId);
    if (ready) return ready;
    // A room the account doesn't sync yet (such as editing or removing its message in a room
    // another account sends in): it's synced for the rest of the session.
    requestRoom(userId, roomId);
    const secondary = await waitForSecondaryRoom(userId, roomId);
    if (!secondary) throw new Error(`Couldn't act as ${userId} in ${roomId}: it hasn't synced the room`);
    return secondary;
}

/** Who the primary acts as in a room: the account managing it in Room Settings, the account a borrowed room is from, or itself. */
export function actingUserIdIn(roomId: string, primaryUserId: string): string {
    return getManager(roomId) ?? ownUserIdIn(roomId, primaryUserId);
}

/** The server of the account the primary acts as in a room (its local addresses and directory are there). */
export function actingDomainIn(roomId: string, client: MatrixClient): string | null {
    const userId = actingUserIdIn(roomId, client.getSafeUserId());
    return userId === client.getUserId() ? client.getDomain() : userId.slice(userId.indexOf(":") + 1);
}

let statePatched = false;

/**
 * Whether the user may send an event or change the room, as the UI asks it (always as the
 * primary): as the account it acts as in the room (actingUserIdIn).
 */
function patchStatePermission(): void {
    if (statePatched) return;
    statePatched = true;
    for (const method of ["maySendStateEvent", "maySendEvent"] as const) {
        const original = RoomState.prototype[method];
        RoomState.prototype[method] = function (this: RoomState, eventType: string, userId: string) {
            if (!primary || userId !== primary.getUserId() || !this.roomId) {
                return original.call(this, eventType, userId);
            }
            return original.call(this, eventType, actingUserIdIn(this.roomId, userId));
        };
    }
}

let redactionPatched = false;

/**
 * Whether the user may remove an event, as the UI asks it (always as the primary): in a borrowed
 * room, as the account that's in it; and an event one of the user's other accounts sent, as that
 * account (removing it goes through that account, see redactEvent above).
 */
function patchRedactionPermission(): void {
    if (redactionPatched) return;
    redactionPatched = true;
    const original = RoomState.prototype.maySendRedactionForEvent;
    originalMaySendRedaction = original;
    RoomState.prototype.maySendRedactionForEvent = function (this: RoomState, event: MatrixEvent, userId: string) {
        if (!primary || userId !== primary.getUserId()) return original.call(this, event, userId);
        if (moderatorsIn(primary, this.roomId).some((id) => original.call(this, event, id))) return true;
        const sender = event.getSender();
        return !!sender && isOwnAccount(primary, sender) && original.call(this, event, sender);
    };
}

let originalMaySendRedaction: RoomState["maySendRedactionForEvent"] | undefined;

/** Whether `userId` may remove `event`, by the room's own rules (not the patched check above). */
function mayRedactAs(state: RoomState, event: MatrixEvent, userId: string): boolean {
    return (originalMaySendRedaction ?? state.maySendRedactionForEvent).call(state, event, userId);
}

/**
 * The user's accounts that may moderate a room for them, in order: the account managing it in Room
 * Settings, the account chosen to send in it (the composer's), and the account the room is from.
 */
export function moderatorsIn(client: MatrixClient, roomId: string): string[] {
    const primaryUserId = client.getSafeUserId();
    const candidates = [getManager(roomId), getSender(client, roomId), ownUserIdIn(roomId, primaryUserId)];
    return [...new Set(candidates.filter((id): id is string => !!id))];
}
