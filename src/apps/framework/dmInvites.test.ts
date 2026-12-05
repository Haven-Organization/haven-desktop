// @vitest-environment happy-dom
// Haven: a room joined from an invite marked as a direct message is recorded as a DM, from wherever it's joined.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientEvent, EventType, MatrixEvent, Room, RoomStateEvent, SyncState } from "matrix-js-sdk/src/matrix";
import { stubClient } from "test-utils";

import { dmInviterToRecord, startDmInviteRecording } from "./dmInvites";

const mocks = vi.hoisted(() => ({ setDMRoom: vi.fn() }));
vi.mock("../../../element-web/apps/web/src/Rooms", () => ({ setDMRoom: mocks.setDMRoom }));

const BOT = "@fediverse:example.org";

describe("DMs joined from DM invites", () => {
    const client = stubClient();
    const me = client.getSafeUserId();
    let direct: Record<string, string[]>;
    let synced: boolean;

    function member(userId: string, content: object, extra: object = {}): MatrixEvent {
        return new MatrixEvent({
            type: "m.room.member",
            state_key: userId,
            sender: userId,
            room_id: "!dm:example.org",
            event_id: `$${userId}${Math.random()}`,
            content,
            ...extra,
        });
    }

    /** A room the user joined from `invite`, with the bot that invited them in it or not. */
    function joinedRoom(invite: object = { membership: "invite", is_direct: true }, botJoined = true): Room {
        const room = new Room("!dm:example.org", client, me);
        room.updateMyMembership("join");
        room.currentState.setStateEvents([
            member(BOT, { membership: botJoined ? "join" : "leave" }),
            member(me, { membership: "join" }, { unsigned: { prev_content: invite, prev_sender: BOT } }),
        ]);
        return room;
    }

    beforeEach(() => {
        localStorage.clear();
        direct = {};
        synced = true;
        mocks.setDMRoom.mockReset().mockResolvedValue(undefined);
        vi.mocked(client.getAccountData).mockImplementation((type: string) =>
            type === EventType.Direct ? new MatrixEvent({ type, content: direct }) : undefined,
        );
        vi.mocked(client.isGuest).mockReturnValue(false);
        client.isInitialSyncComplete = () => synced;
    });
    afterEach(() => vi.mocked(client.getRooms).mockReturnValue([]));

    it("records a room joined from a DM invite under whoever invited the user", () => {
        expect(dmInviterToRecord(client, joinedRoom())).toBe(BOT);
    });

    it("leaves rooms that aren't, are already DMs, or whose inviter has left", () => {
        expect(dmInviterToRecord(client, joinedRoom({ membership: "invite" }))).toBeUndefined();
        expect(dmInviterToRecord(client, joinedRoom(undefined, false))).toBeUndefined();
        direct = { "@someone:example.org": ["!dm:example.org"] };
        expect(dmInviterToRecord(client, joinedRoom())).toBeUndefined();
    });

    it("records each room once, on joining and on starting, and not before the first sync", async () => {
        const room = joinedRoom();
        vi.mocked(client.getRooms).mockReturnValue([room]);
        synced = false;
        const stop = startDmInviteRecording(client);
        // A join seen during the first sync waits for it to finish, when m.direct is in.
        client.emit(RoomStateEvent.Members, new MatrixEvent(), room.currentState, room.getMember(me)!);
        await Promise.resolve();
        expect(mocks.setDMRoom).not.toHaveBeenCalled();

        synced = true;
        client.emit(ClientEvent.Sync, SyncState.Prepared, null);
        await vi.waitFor(() => expect(mocks.setDMRoom).toHaveBeenCalledWith(client, "!dm:example.org", BOT));

        // Not again, even if the user takes it out of their DMs.
        client.emit(RoomStateEvent.Members, new MatrixEvent(), room.currentState, room.getMember(me)!);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(mocks.setDMRoom).toHaveBeenCalledOnce();
        stop();
    });
});
