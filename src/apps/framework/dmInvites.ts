/*
 * Haven: a room joined from an invite marked as a direct message is a DM, wherever it was joined
 * from. Element only records it as one (in m.direct, Rooms.setDMRoom) while the room is open on
 * screen, from the invite's is_direct that the join event carries over. A room joined anywhere else
 * (the room list, an app, a bridge's Notifications room) then sat under Rooms rather than People,
 * and once the user's membership changed again (a new display name) the hint was gone for good.
 *
 * This records it on joining, and on starting for rooms already joined whose membership still
 * carries the hint, while the user who invited them is still in the room. Only rooms m.direct
 * doesn't list yet, and each room only once on this device, so a room the user later stops treating
 * as a DM isn't made one again.
 */

import {
    ClientEvent,
    EventType,
    type MatrixClient,
    type MatrixEvent,
    type Room,
    RoomStateEvent,
    type RoomMember,
    type RoomState,
    SyncState,
} from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";

import { setDMRoom } from "../../../element-web/apps/web/src/Rooms";

const doneKey = (userId: string): string => `haven_dm_invites_recorded|${userId}`;

function recordedRooms(userId: string): Set<string> {
    try {
        const value = JSON.parse(localStorage.getItem(doneKey(userId)) ?? "[]");
        return new Set(Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
    } catch {
        return new Set();
    }
}

function noteRecorded(userId: string, roomId: string): void {
    const rooms = recordedRooms(userId);
    rooms.add(roomId);
    localStorage.setItem(doneKey(userId), JSON.stringify([...rooms]));
}

/** Whether m.direct lists the room under anyone. */
function isListedAsDM(client: MatrixClient, roomId: string): boolean {
    const content = client.getAccountData(EventType.Direct)?.getContent() ?? {};
    return Object.values(content).some((rooms) => Array.isArray(rooms) && rooms.includes(roomId));
}

/** Who invited the user to `room` as a DM, if they joined it from such an invite and that user's still there. */
export function dmInviterToRecord(client: MatrixClient, room: Room): string | undefined {
    const userId = client.getSafeUserId();
    if (room.getMyMembership() !== KnownMembership.Join) return undefined;
    if (recordedRooms(userId).has(room.roomId) || isListedAsDM(client, room.roomId)) return undefined;
    const inviter = room.getMember(userId)?.getDMInviter();
    if (!inviter || inviter === userId) return undefined;
    return room.getMember(inviter)?.membership === KnownMembership.Join ? inviter : undefined;
}

/** Starts recording DMs joined from DM invites. Returns what stops it. */
export function startDmInviteRecording(client: MatrixClient): () => void {
    if (client.isGuest()) return () => {};
    let stopped = false;
    // One at a time: each write replaces all of m.direct with what's known when it starts.
    let queue = Promise.resolve();
    const check = (room: Room): void => {
        // Not before the first sync is done: m.direct may not be in yet, and writing it then
        // (setDMRoom writes it whole) would lose every DM it lists. Rooms joined by then are
        // looked at once it's done.
        if (!client.isInitialSyncComplete()) return;
        queue = queue.then(async () => {
            if (stopped || !client.isInitialSyncComplete()) return;
            const inviter = dmInviterToRecord(client, room);
            if (!inviter) return;
            try {
                await setDMRoom(client, room.roomId, inviter);
                noteRecorded(client.getSafeUserId(), room.roomId);
            } catch (e) {
                logger.warn("Couldn't record a DM joined from a DM invite", e);
            }
        });
    };

    const onMembers = (_event: MatrixEvent, state: RoomState, member: RoomMember): void => {
        if (member.userId !== client.getUserId() || member.membership !== KnownMembership.Join) return;
        const room = client.getRoom(state.roomId);
        if (room) check(room);
    };
    const checkJoined = (): void => {
        for (const room of client.getRooms()) check(room);
    };
    const onSync = (state: SyncState, prev: SyncState | null): void => {
        if (state === SyncState.Prepared || (state === SyncState.Syncing && prev === null)) {
            client.off(ClientEvent.Sync, onSync);
            checkJoined();
        }
    };

    client.on(RoomStateEvent.Members, onMembers);
    if (client.isInitialSyncComplete()) checkJoined();
    else client.on(ClientEvent.Sync, onSync);
    return () => {
        stopped = true;
        client.off(RoomStateEvent.Members, onMembers);
        client.off(ClientEvent.Sync, onSync);
    };
}
