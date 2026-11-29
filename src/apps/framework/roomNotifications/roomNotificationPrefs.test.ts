// @vitest-environment happy-dom
// Haven: a room's notifications On/Off, and its system notification and sound choices.
import { describe, it, expect, beforeEach } from "vitest";
import { type MatrixClient, MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";

import {
    getRoomNotificationPrefs,
    ROOM_NOTIFICATION_PREFS_TYPE,
    setRoomNotificationPrefs,
    setRoomNotificationsOn,
} from "./roomNotificationPrefs";
import { RoomNotifState } from "../../../../element-web/apps/web/src/RoomNotifs";

const ROOM_ID = "!notifications:example.org";

/** A client with one room, whose room account data writes land at once. */
function makeClient(): { client: MatrixClient; room: Room } {
    const accountData = new Map<string, MatrixEvent>();
    const room = { roomId: ROOM_ID, getAccountData: (type: string) => accountData.get(type) } as unknown as Room;
    const client = {
        getRoom: (id: string) => (id === ROOM_ID ? room : null),
        setRoomAccountData: async (_roomId: string, type: string, content: object) => {
            accountData.set(type, new MatrixEvent({ type, content }));
            return {};
        },
    } as unknown as MatrixClient;
    return { client, room };
}

describe("room notification preferences", () => {
    let client: MatrixClient;
    let room: Room;
    beforeEach(() => ({ client, room } = makeClient()));

    it("shows system notifications and plays sound until turned off", async () => {
        expect(getRoomNotificationPrefs(room)).toEqual({ popup: true, sound: true, levelWhenOn: undefined });
        await setRoomNotificationPrefs(client, ROOM_ID, { popup: false });
        await setRoomNotificationPrefs(client, ROOM_ID, { sound: false });
        expect(getRoomNotificationPrefs(room)).toMatchObject({ popup: false, sound: false });
    });

    it("keeps fields it doesn't know about", async () => {
        await client.setRoomAccountData(ROOM_ID, ROOM_NOTIFICATION_PREFS_TYPE as never, { future: 1 } as never);
        await setRoomNotificationPrefs(client, ROOM_ID, { sound: false });
        expect(room.getAccountData(ROOM_NOTIFICATION_PREFS_TYPE as never)?.getContent()).toEqual({
            future: 1,
            sound: false,
        });
    });

    it("turning off mutes the room, and turning on goes back to the level it was at", async () => {
        const states: RoomNotifState[] = [];
        await setRoomNotificationsOn(client, ROOM_ID, false, RoomNotifState.MentionsOnly, (s) => states.push(s));
        expect(states).toEqual([RoomNotifState.Mute]);
        await setRoomNotificationsOn(client, ROOM_ID, true, RoomNotifState.Mute, (s) => states.push(s));
        expect(states).toEqual([RoomNotifState.Mute, RoomNotifState.MentionsOnly]);
    });

    it("turns on at the default level when none was remembered", async () => {
        const states: RoomNotifState[] = [];
        await setRoomNotificationsOn(client, ROOM_ID, true, RoomNotifState.Mute, (s) => states.push(s));
        expect(states).toEqual([RoomNotifState.AllMessages]);
    });
});
