// @vitest-environment happy-dom
/*
 * Rooms borrowed from other accounts: shown through the primary client, with its room-specific
 * calls sent through the account in the room, until the primary has its own copy.
 */

import { EventEmitter } from "events";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
    ClientEvent,
    EventStatus,
    MatrixEvent,
    PendingEventOrdering,
    Room as SdkRoom,
    RoomEvent,
    type MatrixClient,
    type Room,
} from "matrix-js-sdk/src/matrix";
import { stubClient } from "test-utils";
import { RoomState } from "matrix-js-sdk/src/models/room-state";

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
    // The account syncs a room asked for (as if at once), and is waited for until it has.
    requestRoom: vi.fn((userId: string, roomId: string) => {
        secondaries.get(userId)?.store.storeRoom(fakeRoom(roomId));
    }),
    waitForSecondaryRoom: async (userId: string, roomId: string) => {
        const client = secondaries.get(userId);
        return client?.getRoom(roomId) ? client : undefined;
    },
}));

import {
    borrowRoom,
    findBorrowedRoom,
    getBorrowedRoomOwner,
    hasBorrowedRooms,
    installBorrowedRooms,
    onBorrowedRoomsChanged,
    ownUserIdIn,
    returnRoom,
} from "./borrowedRooms";
import { getLastTimestamp } from "../../../../element-web/apps/web/src/stores/room-list-v3/skip-list/sorters/utils/getLastTimestamp";
import { chooseSyncMethod, requestRoom } from "./secondarySync";
import { SEND_AS_EVENT_TYPE, accountsInRoom, getSender, holdManager, holdSender, setSender } from "./sendAs";

function fakeRoom(roomId: string, membership = "join", senders: Record<string, string> = {}): Room {
    const room = new EventEmitter() as unknown as Room & EventEmitter;
    Object.assign(room, {
        roomId,
        getMyMembership: () => membership,
        currentState: { getMembers: () => [] },
        getMember: () => null,
        findEventById: (id: string) => (senders[id] ? { getSender: () => senders[id] } : undefined),
        getLiveTimeline: () => ({ getState: () => ({ getSentinelMember: () => null }) }),
        updatePendingEvent: vi.fn(),
    });
    return room;
}

let txnCount = 0;

function fakeClient(rooms: Room[] = [], userId = "@primary:example.org"): MatrixClient & EventEmitter {
    const store = new Map(rooms.map((r) => [r.roomId, r]));
    const accountData = new Map<string, unknown>();
    const client = new EventEmitter() as unknown as MatrixClient & EventEmitter;
    Object.assign(client, {
        store: { getRoom: (id: string) => store.get(id) ?? null, storeRoom: (r: Room) => store.set(r.roomId, r) },
        getRoom: (id: string) => store.get(id) ?? null,
        getRooms: () => [...store.values()],
        getVisibleRooms: () => [...store.values()],
        // Like the SDK's: makes the local echo (adding it to a real room), then sends it.
        sendEvent: vi.fn((roomId: string, ...rest: unknown[]) => {
            const type = rest.find((arg) => typeof arg === "string" && !arg.startsWith("$")) as string;
            const content = (rest.find((arg) => typeof arg === "object" && arg !== null) ?? {}) as object;
            const event = new MatrixEvent({ type, content, room_id: roomId, sender: userId, event_id: "~local" });
            event.setTxnId(`txn${++txnCount}`);
            event.setStatus(EventStatus.SENDING);
            const room = store.get(roomId) ?? null;
            if (room instanceof SdkRoom) room.addPendingEvent(event, event.getTxnId()!);
            return (client as unknown as { encryptAndSendEvent: (...a: unknown[]) => unknown }).encryptAndSendEvent(
                room,
                event,
            );
        }),
        encryptAndSendEvent: vi.fn(async () => userId),
        sendTyping: vi.fn(async () => userId),
        redactEvent: vi.fn(async () => userId),
        sendStateEvent: vi.fn(async () => userId),
        deleteAlias: vi.fn(async () => userId),
        reportEvent: vi.fn(async () => userId),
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

    it("hands over to the primary's copy when it joins, telling listeners once that copy is the one shown", () => {
        const room = fakeRoom("!other:example.org") as Room & EventEmitter;
        borrowRoom(room, owner);
        const ownersSeen: unknown[] = [];
        const unsubscribe = onBorrowedRoomsChanged(() =>
            ownersSeen.push(getBorrowedRoomOwner("!other:example.org")?.getUserId()),
        );

        // As the SDK's sync does for a room that's new to it: membership, then the store, then Room.
        const own = fakeRoom("!other:example.org");
        primary.emit(RoomEvent.MyMembership, own, "join", undefined);
        primary.store.storeRoom(own);
        primary.emit(ClientEvent.Room, own);
        unsubscribe();

        expect(ownersSeen.at(-1)).toBeUndefined();
        expect(ownersSeen.length).toBeGreaterThan(0);
        expect(primary.getRoom("!other:example.org")).toBe(own);
        expect(dispatched.at(-1)).toEqual(expect.objectContaining({ room, membership: "leave" }));

        // The other account's copy must not repeat every event the primary's copy already has.
        const onTimeline = vi.fn();
        primary.on(RoomEvent.Timeline, onTimeline);
        room.emit(RoomEvent.Timeline, "event");
        expect(onTimeline).not.toHaveBeenCalled();
    });

    it("announces the primary's copy when it rejoins a room it had left, and gives it back on leaving", async () => {
        let membership = "leave";
        const own = fakeRoom("!again:example.org");
        own.getMyMembership = () => membership;
        primary.store.storeRoom(own);
        const room = fakeRoom("!again:example.org") as Room & EventEmitter;
        borrowRoom(room, owner);
        expect(primary.getRoom("!again:example.org")).toBe(room);

        const onRoom = vi.fn();
        primary.on(ClientEvent.Room, onRoom);
        membership = "join";
        primary.emit(RoomEvent.MyMembership, own, "join", "leave");
        await vi.waitFor(() => expect(onRoom).toHaveBeenCalledWith(own));
        expect(primary.getRoom("!again:example.org")).toBe(own);

        membership = "leave";
        primary.emit(RoomEvent.MyMembership, own, "leave", "join");
        const onTimeline = vi.fn();
        primary.on(RoomEvent.Timeline, onTimeline);
        await vi.waitFor(() =>
            expect(dispatched.at(-1)).toEqual(expect.objectContaining({ room, membership: "join" })),
        );
        expect(primary.getRoom("!again:example.org")).toBe(room);
        room.emit(RoomEvent.Timeline, "event");
        expect(onTimeline).toHaveBeenCalledTimes(1);
    });

    it("finds a borrowed room by ID or address, until the primary is in it", () => {
        const room = fakeRoom("!other:example.org");
        Object.assign(room, { getCanonicalAlias: () => "#a:example.org", getAltAliases: () => ["#b:example.org"] });
        borrowRoom(room, owner);
        for (const id of ["!other:example.org", "#a:example.org", "#b:example.org"])
            expect(findBorrowedRoom(id)).toBe(room);
        expect(findBorrowedRoom("#c:example.org")).toBeUndefined();
        primary.store.storeRoom(fakeRoom("!other:example.org"));
        expect(findBorrowedRoom("#a:example.org")).toBeUndefined();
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

    it("posts as the account held for a post, but not chat, replies or reactions, until it's let go", async () => {
        // Even with Secondary Sync off for it.
        localStorage.setItem("haven_accounts", JSON.stringify([{ userId: "@other:example.org", dbPrefix: "haven-2" }]));
        const send = (type: string, content: object): Promise<unknown> =>
            primary.sendEvent(SHARED, type as any, content as any);
        const release = holdSender(SHARED, "@other:example.org");
        expect(await send("m.room.message", {})).toBe("@other:example.org");
        expect(await send("m.room.message", { "software.haven.social.chat": true })).toBe("@primary:example.org");
        expect(await send("m.room.message", { "m.relates_to": { rel_type: "m.thread" } })).toBe("@primary:example.org");
        expect(await send("m.reaction", { "m.relates_to": { rel_type: "m.annotation" } })).toBe("@primary:example.org");
        release();
        expect(await send("m.room.message", {})).toBe("@primary:example.org");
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

    it("manages a room as the account chosen in Room Settings, while it's chosen", async () => {
        const state = new RoomState(SHARED);
        // The room and its members first: the power levels then give them their levels.
        state.setStateEvents([
            new MatrixEvent({
                type: "m.room.create",
                state_key: "",
                room_id: SHARED,
                event_id: "$create",
                sender: "@other:example.org",
                content: { room_version: "10" },
            }),
            ...["@primary:example.org", "@other:example.org"].map(
                (userId) =>
                    new MatrixEvent({
                        type: "m.room.member",
                        state_key: userId,
                        room_id: SHARED,
                        event_id: `$${userId}`,
                        sender: userId,
                        content: { membership: "join" },
                    }),
            ),
        ]);
        state.setStateEvents([
            new MatrixEvent({
                type: "m.room.power_levels",
                state_key: "",
                room_id: SHARED,
                event_id: "$pl",
                sender: "@other:example.org",
                content: { users: { "@other:example.org": 100 }, state_default: 50 },
            }),
        ]);
        const setName = (): Promise<unknown> => primary.sendStateEvent(SHARED, "m.room.name" as any, {} as any, "");
        expect(state.maySendStateEvent("m.room.name", "@primary:example.org")).toBe(false);
        expect(await setName()).toBe("@primary:example.org");

        const release = holdManager(SHARED, "@other:example.org");
        expect(state.maySendStateEvent("m.room.name", "@primary:example.org")).toBe(true);
        expect(await setName()).toBe("@other:example.org");
        expect(await primary.deleteAlias("#shared:example.org")).toBe("@other:example.org");
        // Removing someone else's event (moderation)
        expect(await primary.redactEvent(SHARED, "$someone")).toBe("@other:example.org");

        release();
        expect(state.maySendStateEvent("m.room.name", "@primary:example.org")).toBe(false);
        expect(await setName()).toBe("@primary:example.org");
        expect(await primary.deleteAlias("#shared:example.org")).toBe("@primary:example.org");
    });

    it("removes and reports as the account chosen to send in the room, when it may", async () => {
        const state = new RoomState(SHARED);
        state.setStateEvents([
            new MatrixEvent({
                type: "m.room.create",
                state_key: "",
                room_id: SHARED,
                event_id: "$create",
                sender: "@other:example.org",
                content: { room_version: "10" },
            }),
            ...["@primary:example.org", "@other:example.org", "@someone:example.org"].map(
                (userId) =>
                    new MatrixEvent({
                        type: "m.room.member",
                        state_key: userId,
                        room_id: SHARED,
                        event_id: `$${userId}`,
                        sender: userId,
                        content: { membership: "join" },
                    }),
            ),
        ]);
        state.setStateEvents([
            new MatrixEvent({
                type: "m.room.power_levels",
                state_key: "",
                room_id: SHARED,
                event_id: "$pl",
                sender: "@other:example.org",
                content: { users: { "@other:example.org": 100 }, redact: 50 },
            }),
        ]);
        const someones = new MatrixEvent({
            type: "m.room.message",
            room_id: SHARED,
            event_id: "$someones",
            sender: "@someone:example.org",
            content: { body: "hi" },
        });
        primary.getRoom(SHARED)!.findEventById = ((id: string) => (id === "$someones" ? someones : undefined)) as any;
        primary.getRoom(SHARED)!.currentState = state;

        expect(state.maySendRedactionForEvent(someones, "@primary:example.org")).toBe(false);
        expect(await primary.reportEvent(SHARED, "$someones", -100, "")).toBe("@primary:example.org");

        await setSender(primary, SHARED, "@other:example.org");
        expect(state.maySendRedactionForEvent(someones, "@primary:example.org")).toBe(true);
        expect(await primary.redactEvent(SHARED, "$someones")).toBe("@other:example.org");
        expect(await primary.reportEvent(SHARED, "$someones", -100, "")).toBe("@other:example.org");
    });

    it("lists the user's accounts in a room, the room's own first", () => {
        expect(accountsInRoom(primary, SHARED)).toEqual(["@primary:example.org"]);
        primary.getRoom(SHARED)!.getMember = ((userId: string) =>
            userId === "@other:example.org" ? { membership: "join" } : null) as any;
        expect(accountsInRoom(primary, SHARED)).toEqual(["@primary:example.org", "@other:example.org"]);
    });

    it("edits and removes another account's event in a room it doesn't sync yet", async () => {
        const unsynced = fakeClient([], "@other:example.org");
        secondaries.set("@other:example.org", unsynced);
        const edit = { "m.relates_to": { rel_type: "m.replace", event_id: "$theirs" } };
        expect(await primary.sendEvent(SHARED, "m.room.message" as any, edit as any)).toBe("@other:example.org");
        expect(requestRoom).toHaveBeenCalledWith("@other:example.org", SHARED);
        // Through its local echo, which the primary made.
        expect(unsynced.sendEvent).toHaveBeenCalledWith(SHARED, null, "m.room.message", edit, expect.any(String));
        expect(await primary.redactEvent(SHARED, "$theirs")).toBe("@other:example.org");
    });
});

describe("another account's messages in the primary's rooms", () => {
    const SHARED = "!shared:example.org";
    const OTHER = "@other:example.org";
    let primary: ReturnType<typeof fakeClient>;
    let other: ReturnType<typeof fakeClient>;
    let room: SdkRoom;
    /** The primary's own send, from before installBorrowedRooms wrapped it. */
    let primarySend: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        settings.lab = true;
        localStorage.setItem(
            "haven_accounts",
            JSON.stringify([
                { userId: "@primary:example.org", dbPrefix: "" },
                { userId: OTHER, dbPrefix: "haven-2", secondaryEnabled: true },
            ]),
        );
        room = new SdkRoom(SHARED, stubClient(), "@primary:example.org", {
            pendingEventOrdering: PendingEventOrdering.Detached,
        });
        vi.spyOn(room, "getMyMembership").mockReturnValue("join");
        // Both in the room, so their members have avatars of their own.
        room.currentState.setStateEvents(
            ["@primary:example.org", OTHER].map(
                (userId) =>
                    new MatrixEvent({
                        type: "m.room.member",
                        state_key: userId,
                        sender: userId,
                        room_id: SHARED,
                        event_id: `$member_${userId}`,
                        content: { membership: "join", displayname: userId, avatar_url: `mxc://example.org/${userId}` },
                    }),
            ),
        );
        primary = fakeClient([room]);
        primarySend = (primary as unknown as { encryptAndSendEvent: ReturnType<typeof vi.fn> }).encryptAndSendEvent;
        other = fakeClient([fakeRoom(SHARED)], OTHER);
        secondaries.clear();
        secondaries.set(OTHER, other);
        installBorrowedRooms(primary);
    });

    it("shows the message at once as sending, from that account, and sends it through that account", async () => {
        let resolveSend!: (response: { event_id: string }) => void;
        vi.mocked(other.sendEvent).mockImplementationOnce(
            () => new Promise((resolve) => (resolveSend = resolve)) as never,
        );
        const release = holdSender(SHARED, OTHER);
        const sent = primary.sendEvent(SHARED, "m.room.message" as any, { body: "Hello" } as any);
        release();

        const [echo] = room.getPendingEvents();
        expect(echo.getSender()).toBe(OTHER);
        // Its member too, which the avatar and name are from.
        expect(echo.sender?.userId).toBe(OTHER);
        expect(echo.status).toBe(EventStatus.SENDING);
        // The primary didn't send it itself.
        expect(primarySend).not.toHaveBeenCalled();
        await vi.waitFor(() =>
            expect(other.sendEvent).toHaveBeenCalledWith(
                SHARED,
                null,
                "m.room.message",
                { body: "Hello" },
                echo.getTxnId(),
            ),
        );

        resolveSend({ event_id: "$real" });
        expect(await sent).toEqual({ event_id: "$real" });
        expect(echo.status).toBe(EventStatus.SENT);
        expect(echo.getId()).toBe("$real");
    });

    it("swaps in the synced copy, which has no transaction ID, without showing the message twice", async () => {
        vi.mocked(other.sendEvent).mockResolvedValueOnce({ event_id: "$real" } as never);
        const release = holdSender(SHARED, OTHER);
        await primary.sendEvent(SHARED, "m.room.message" as any, { body: "Hello" } as any);
        release();

        const synced = new MatrixEvent({
            type: "m.room.message",
            content: { body: "Hello" },
            room_id: SHARED,
            sender: OTHER,
            event_id: "$real",
            origin_server_ts: Date.now(),
        });
        await room.addLiveEvents([synced], { addToState: false });
        expect(room.getPendingEvents()).toHaveLength(0);
        expect(
            room
                .getLiveTimeline()
                .getEvents()
                .map((e) => e.getId()),
        ).toEqual(["$real"]);
        expect(room.getLiveTimeline().getEvents()[0].sender?.userId).toBe(OTHER);
    });

    it("marks the message as failed, and retries it through the same account", async () => {
        vi.mocked(other.sendEvent).mockRejectedValueOnce(new Error("offline"));
        const release = holdSender(SHARED, OTHER);
        await expect(primary.sendEvent(SHARED, "m.room.message" as any, { body: "Hello" } as any)).rejects.toThrow(
            "offline",
        );
        release();
        const [echo] = room.getPendingEvents();
        expect(echo.status).toBe(EventStatus.NOT_SENT);

        // Retry, as the SDK does it: back to sending, then send.
        vi.mocked(other.sendEvent).mockResolvedValueOnce({ event_id: "$real" } as never);
        room.updatePendingEvent(echo, EventStatus.SENDING);
        await (
            primary as unknown as { encryptAndSendEvent: (...a: unknown[]) => Promise<unknown> }
        ).encryptAndSendEvent(room, echo);
        expect(echo.status).toBe(EventStatus.SENT);
        expect(primarySend).not.toHaveBeenCalled();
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
