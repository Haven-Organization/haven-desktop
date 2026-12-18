// @vitest-environment happy-dom
/*
 * Rooms borrowed from other accounts: shown through the primary client, with its room-specific
 * calls sent through the account in the room, until the primary has its own copy.
 */

import { EventEmitter } from "events";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { RoomEvent, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

const dispatched: Array<{ action: string; membership?: string; oldMembership?: string; room?: unknown }> = [];
vi.mock("../../../../element-web/apps/web/src/dispatcher/dispatcher", () => ({
    default: { dispatch: (payload: (typeof dispatched)[number]) => dispatched.push(payload), register: () => "" },
}));

// Hoisted with the mock: some stores read a setting as soon as they're imported.
const settings = vi.hoisted(() => ({ lab: false }));
vi.mock("../../../../element-web/apps/web/src/settings/SettingsStore", () => ({
    default: { getValue: () => settings.lab, watchSetting: () => "", unwatchSetting: () => {} },
}));

const secondaries = new Map<string, MatrixClient>();
vi.mock("./secondarySync", async (original) => ({
    ...(await original<object>()),
    getSecondaryClient: (userId: string) => secondaries.get(userId),
}));

import {
    borrowRoom,
    getBorrowedRoomOwner,
    hasBorrowedRooms,
    installBorrowedRooms,
    ownUserIdIn,
    returnRoom,
} from "./borrowedRooms";
import { getLastTimestamp } from "../../../../element-web/apps/web/src/stores/room-list-v3/skip-list/sorters/utils/getLastTimestamp";
import { chooseSyncMethod } from "./secondarySync";
import { SEND_AS_EVENT_TYPE, getSender, setSender } from "./sendAs";

function fakeRoom(roomId: string, membership = "join", senders: Record<string, string> = {}): Room {
    const room = new EventEmitter() as unknown as Room & EventEmitter;
    Object.assign(room, {
        roomId,
        getMyMembership: () => membership,
        currentState: { getMembers: () => [] },
        getMember: () => null,
        findEventById: (id: string) => (senders[id] ? { getSender: () => senders[id] } : undefined),
    });
    return room;
}

function fakeClient(rooms: Room[] = [], userId = "@primary:example.org"): MatrixClient & EventEmitter {
    const store = new Map(rooms.map((r) => [r.roomId, r]));
    const accountData = new Map<string, unknown>();
    const client = new EventEmitter() as unknown as MatrixClient & EventEmitter;
    Object.assign(client, {
        store: { getRoom: (id: string) => store.get(id) ?? null },
        getRoom: (id: string) => store.get(id) ?? null,
        getRooms: () => [...store.values()],
        getVisibleRooms: () => [...store.values()],
        sendEvent: vi.fn(async () => userId),
        sendTyping: vi.fn(async () => userId),
        redactEvent: vi.fn(async () => userId),
        getCrypto: () => undefined,
        getUserId: () => userId,
        getSafeUserId: () => userId,
        getAccountData: (type: string) =>
            accountData.has(type) ? { getContent: () => accountData.get(type) } : undefined,
        setAccountData: vi.fn(async (type: string, content: unknown) => void accountData.set(type, content)),
    });
    return client;
}

describe("borrowed rooms", () => {
    let primary: ReturnType<typeof fakeClient>;
    let owner: ReturnType<typeof fakeClient>;

    beforeEach(() => {
        dispatched.length = 0;
        settings.lab = false;
        localStorage.clear();
        secondaries.clear();
        primary = fakeClient([fakeRoom("!own:example.org")]);
        owner = fakeClient([], "@owner:example.org");
        (owner.sendEvent as ReturnType<typeof vi.fn>).mockResolvedValue("owner");
        installBorrowedRooms(primary);
    });

    it("shows a borrowed room through the primary client and announces it", () => {
        const room = fakeRoom("!other:example.org");
        borrowRoom(room, owner);
        expect(primary.getRoom("!other:example.org")).toBe(room);
        expect(primary.getVisibleRooms().map((r) => r.roomId)).toEqual(["!own:example.org", "!other:example.org"]);
        expect(dispatched).toEqual([
            expect.objectContaining({ action: "MatrixActions.Room.myMembership", room, membership: "join" }),
        ]);

        returnRoom("!other:example.org");
        expect(primary.getRoom("!other:example.org")).toBeNull();
        expect(dispatched[1]).toEqual(expect.objectContaining({ room, membership: "leave" }));
    });

    it("sends a borrowed room's calls through the account in it, and others through the primary", async () => {
        borrowRoom(fakeRoom("!other:example.org"), owner);
        expect(await primary.sendEvent("!other:example.org", "m.room.message" as any, {} as any)).toBe("owner");
        expect(await primary.sendEvent("!own:example.org", "m.room.message" as any, {} as any)).toBe(
            "@primary:example.org",
        );
        expect(getBorrowedRoomOwner("!other:example.org")).toBe(owner);
        expect(getBorrowedRoomOwner("!own:example.org")).toBeUndefined();
    });

    it("re-emits a borrowed room's events on the primary client until it's returned", () => {
        const room = fakeRoom("!other:example.org") as Room & EventEmitter;
        borrowRoom(room, owner);
        const onTimeline = vi.fn();
        primary.on(RoomEvent.Timeline, onTimeline);
        room.emit(RoomEvent.Timeline, "event");
        expect(onTimeline).toHaveBeenCalledTimes(1);
        returnRoom("!other:example.org");
        room.emit(RoomEvent.Timeline, "event");
        expect(onTimeline).toHaveBeenCalledTimes(1);
    });

    it("lets the primary's own copy win once it's in the room", () => {
        const primaryCopy = primary.store.getRoom("!own:example.org");
        borrowRoom(fakeRoom("!own:example.org"), owner);
        expect(primary.getRoom("!own:example.org")).toBe(primaryCopy);
        expect(getBorrowedRoomOwner("!own:example.org")).toBeUndefined();
        expect(primary.getVisibleRooms()).toHaveLength(1);
        expect(dispatched).toEqual([]);
    });

    it("says who the user is in a room: the account it's from, or the primary", () => {
        const room = fakeRoom("!theirs:example.org");
        expect(ownUserIdIn(room.roomId, "@primary:example.org")).toBe("@primary:example.org");
        borrowRoom(room, owner);
        expect(ownUserIdIn(room.roomId, "@primary:example.org")).toBe("@owner:example.org");
        expect(ownUserIdIn("!own:example.org", "@primary:example.org")).toBe("@primary:example.org");
        expect(ownUserIdIn(undefined, "@primary:example.org")).toBe("@primary:example.org");
    });

    it("sorts by time, not by Sliding Sync's counters, while rooms are borrowed", () => {
        const message = (ts: number, sender: string): unknown => ({
            getTs: () => ts,
            getSender: () => sender,
            getType: () => "m.room.message",
            getContent: () => ({}),
            getPrevContent: () => ({}),
        });
        const room = fakeRoom("!theirs:example.org");
        Object.assign(room, {
            client: owner,
            getBumpStamp: () => 314,
            getThreads: () => [],
            // The last one is the user's own, from the account that's in the room.
            getLiveTimeline: () => ({ getEvents: () => [message(1000, "@x:y"), message(2000, "@owner:example.org")] }),
        });
        expect(hasBorrowedRooms()).toBe(false);
        expect(getLastTimestamp(room, "@primary:example.org")).toBe(314);
        borrowRoom(room, owner);
        expect(getLastTimestamp(room, "@primary:example.org")).toBe(2000);
    });
});

describe("sending as one of the user's accounts", () => {
    let primary: ReturnType<typeof fakeClient>;
    let other: ReturnType<typeof fakeClient>;
    const SHARED = "!shared:example.org";

    beforeEach(() => {
        settings.lab = true;
        localStorage.setItem(
            "haven_accounts",
            JSON.stringify([
                { userId: "@primary:example.org", dbPrefix: "" },
                { userId: "@other:example.org", dbPrefix: "haven-2", secondaryEnabled: true },
            ]),
        );
        primary = fakeClient([
            fakeRoom(SHARED, "join", { $mine: "@primary:example.org", $theirs: "@other:example.org" }),
        ]);
        other = fakeClient([fakeRoom(SHARED)], "@other:example.org");
        secondaries.clear();
        secondaries.set("@other:example.org", other);
        installBorrowedRooms(primary);
    });

    it("sends as the primary by default, and as the chosen account once chosen", async () => {
        expect(getSender(primary, SHARED)).toBe("@primary:example.org");
        expect(await primary.sendEvent(SHARED, "m.room.message" as any, {} as any)).toBe("@primary:example.org");

        await setSender(primary, SHARED, "@other:example.org");
        expect(primary.getAccountData(SEND_AS_EVENT_TYPE as any)?.getContent()).toEqual({
            [SHARED]: "@other:example.org",
        });
        expect(await primary.sendEvent(SHARED, "m.room.message" as any, {} as any)).toBe("@other:example.org");

        // Choosing the default again forgets the choice.
        await setSender(primary, SHARED, "@primary:example.org");
        expect(primary.getAccountData(SEND_AS_EVENT_TYPE as any)?.getContent()).toEqual({});
    });

    it("falls back to the default when the chosen account is turned off", async () => {
        await setSender(primary, SHARED, "@other:example.org");
        localStorage.setItem(
            "haven_accounts",
            JSON.stringify([{ userId: "@other:example.org", dbPrefix: "haven-2", secondaryEnabled: false }]),
        );
        expect(getSender(primary, SHARED)).toBe("@primary:example.org");
    });

    it("edits and removes an event as the account that sent it", async () => {
        await setSender(primary, SHARED, "@other:example.org");
        const edit = { "m.relates_to": { rel_type: "m.replace", event_id: "$mine" } };
        expect(await primary.sendEvent(SHARED, "m.room.message" as any, edit as any)).toBe("@primary:example.org");
        expect(await primary.redactEvent(SHARED, "$mine")).toBe("@primary:example.org");
        expect(await primary.redactEvent(SHARED, "$theirs")).toBe("@other:example.org");
    });
});

describe("chooseSyncMethod", () => {
    const client = (supported: boolean): MatrixClient =>
        ({ doesServerSupportUnstableFeature: async () => supported }) as unknown as MatrixClient;

    it("uses Sliding Sync when chosen and supported, and Legacy Sync otherwise", async () => {
        expect(await chooseSyncMethod(client(true), "sliding")).toBe("sliding");
        expect(await chooseSyncMethod(client(false), "sliding")).toBe("legacy");
        expect(await chooseSyncMethod(client(true), "legacy")).toBe("legacy");
    });
});
