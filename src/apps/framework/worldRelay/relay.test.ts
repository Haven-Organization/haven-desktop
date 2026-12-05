// @vitest-environment happy-dom
// Haven: the world relay - which rooms it works in, what it asks about, and what it passes on.
import { EventEmitter } from "events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    ClientEvent,
    MatrixError,
    MatrixEvent,
    RoomEvent,
    RoomStateEvent,
    type MatrixClient,
    type Room,
} from "matrix-js-sdk/src/matrix";

import { CALL_MEMBER_TYPE, WORLD_TYPE } from "./policy";
import { WorldRelay, type Question } from "./relay";

const ME = "@me:example.org";
const WORLD = "!world:example.org";
const CHAT = "!chat:example.org";
const SECRET = "!encrypted:example.org";
const SPACE = "!space:example.org";
const OTHER_SPACE = "!otherspace:example.org";

function stateEvent(roomId: string, type: string, key: string, content: object, sender = ME): MatrixEvent {
    return new MatrixEvent({
        type,
        state_key: key,
        content,
        sender,
        room_id: roomId,
        event_id: `$${type}${key}`,
    });
}

function makeRoom(
    roomId: string,
    type: string | undefined,
    opts: { encrypted?: boolean; joinRule?: string; own?: boolean } = {},
): Room {
    const events = new Map<string, Map<string, MatrixEvent>>();
    const add = (t: string, key: string, content: object, by = ME): void => {
        if (!events.has(t)) events.set(t, new Map());
        events
            .get(t)!
            .set(
                key,
                stateEvent(roomId, t, key, content, t === "m.room.create" && !opts.own ? "@maker:example.org" : by),
            );
    };
    add("m.room.create", "", { type });
    add("m.room.name", "", { name: roomId });
    add("m.room.server_acl", "", { deny: ["secret"] });
    add("m.room.member", ME, { membership: "join" });
    add("m.room.member", "@friend:example.org", { membership: "join" });
    add("m.room.power_levels", "", { users: { [ME]: 100 } });
    const call = (service: string): object => ({
        foci_preferred: [{ type: "livekit", livekit_service_url: service }],
    });
    add(CALL_MEMBER_TYPE, "_x", call("https://rtc.elsewhere.example"), "@friend:example.org");
    add(CALL_MEMBER_TYPE, "_me", call("https://self-made.example"));
    return {
        roomId,
        name: roomId,
        getType: () => type,
        hasEncryptionStateEvent: () => !!opts.encrypted,
        getMyMembership: () => "join",
        getJoinRule: () => opts.joinRule ?? "public",
        loadMembersIfNeeded: vi.fn().mockResolvedValue(true),
        findEventById: (id: string) => (id === "$here" ? {} : undefined),
        getMember: (id: string) => (id === "@friend:example.org" ? { powerLevel: 0, membership: "join" } : null),
        getJoinedMemberCount: () => 2,
        getLiveTimeline: () => ({
            getEvents: () => [
                new MatrixEvent({
                    type: "m.room.message",
                    content: { body: "hi" },
                    room_id: roomId,
                    event_id: "$1",
                }),
                new MatrixEvent({ type: "m.room.encrypted", content: {}, room_id: roomId, event_id: "$2" }),
            ],
            getPaginationToken: () => "t",
        }),
        currentState: {
            events,
            getStateEvents: (t: string, key?: string) =>
                key === undefined ? [...(events.get(t)?.values() ?? [])] : (events.get(t)?.get(key) ?? null),
        },
    } as unknown as Room;
}

describe("world relay", () => {
    let emitter: EventEmitter;
    let client: MatrixClient;
    let answer: boolean;
    let asked: Question[];
    let pushed: Record<string, unknown>[];
    let relay: WorldRelay;
    let mocks: Record<string, ReturnType<typeof vi.fn>>;

    const run = async (action: string, params: object = {}): Promise<any> => (await relay.run(action, params)).result;

    beforeEach(() => {
        emitter = new EventEmitter();
        answer = true;
        asked = [];
        pushed = [];
        const rooms = [
            makeRoom(WORLD, WORLD_TYPE),
            makeRoom(CHAT, undefined),
            makeRoom(SECRET, WORLD_TYPE, { encrypted: true }),
            makeRoom(SPACE, "m.space", { own: true }),
            makeRoom(OTHER_SPACE, "m.space"),
        ];
        mocks = {
            sendStateEvent: vi.fn().mockResolvedValue({ event_id: "$s" }),
            leave: vi.fn().mockResolvedValue({}),
            joinRoom: vi.fn().mockResolvedValue({ roomId: "!new:example.org" }),
            getRoomSummary: vi.fn(),
            kick: vi.fn().mockResolvedValue({}),
            ban: vi.fn().mockResolvedValue({}),
            getOpenIdToken: vi.fn().mockResolvedValue({ access_token: "openid-secret" }),
            setAccountDataRaw: vi.fn().mockResolvedValue({}),
            authedRequest: vi.fn().mockResolvedValue({ event_id: "$m" }),
            getStateEvent: vi.fn(async (_room: string, type: string): Promise<object> => {
                if (type === "m.room.member") return { membership: "join", displayname: "Me", other: 1 };
                if (type === "m.room.power_levels") return { users: { [ME]: 100 } };
                throw new MatrixError({ errcode: "M_NOT_FOUND" }, 404);
            }),
            uploadContent: vi.fn().mockResolvedValue({ content_uri: "mxc://a/b" }),
        };
        client = Object.assign(emitter, {
            ...mocks,
            http: {
                authedRequest: mocks.authedRequest,
                getUrl: (path: string) => new URL(`https://hs.example.org${path}`),
            },
            getAccessToken: () => "token",
            whoami: vi.fn().mockResolvedValue({}),
            getDomain: () => "example.org",
            getProfileInfo: vi.fn().mockResolvedValue({ displayname: "F", secret: 1 }),
            getSafeUserId: () => ME,
            getDeviceId: () => "DEV",
            getUser: () => undefined,
            getIgnoredUsers: () => [],
            getRooms: () => rooms,
            getRoom: (id: string) => rooms.find((room) => room.roomId === id) ?? null,
            getAccountData: (type: string) =>
                type === "software.haven.world.space" ? { getContent: () => ({ room_id: SPACE }) } : undefined,
            store: {
                accountData: new Map(
                    ["software.haven.world.items", "m.direct", "m.secret_storage.default_key"].map((type) => [
                        type,
                        { getContent: () => ({ of: type }) },
                    ]),
                ),
            },
            getCachedCapabilities: () => ({ "org.matrix.msc4140.delayed_events": { max_delay_ms: 5000, secret: 1 } }),
            doesServerSupportUnstableFeature: vi.fn().mockResolvedValue(true),
            getClientWellKnown: () => ({
                "org.matrix.msc4143.rtc_foci": [
                    { type: "livekit", livekit_service_url: "https://rtc.example.org/jwt" },
                ],
            }),
        }) as unknown as MatrixClient;
        relay = new WorldRelay(client, {
            appName: "Buzzar",
            ask: async (question) => {
                asked.push(question);
                return answer;
            },
            push: (update) => pushed.push(update),
        });
        vi.stubGlobal("fetch", vi.fn());
    });

    it("refuses anything that isn't an action", async () => {
        for (const action of ["toString", "constructor", "GET /account", "", "__proto__"]) {
            await expect(run(action)).rejects.toThrow("Not allowed");
        }
    });

    it("shows worlds and the Buzzar space, and no other room or account data", async () => {
        const session = await run("session");
        expect(session.rooms.map((room: any) => room.room_id)).toEqual([WORLD, SPACE]);
        expect(session.account_data.map((data: any) => data.type)).toEqual(["software.haven.world.items"]);
        const json = JSON.stringify(session);
        for (const hidden of [CHAT, SECRET, OTHER_SPACE, "server_acl", "secret"]) {
            expect(json).not.toContain(hidden);
        }
    });

    it("works in worlds only", async () => {
        for (const room_id of [CHAT, SECRET, SPACE, "!unknown:example.org"]) {
            await expect(run("world.enter", { room_id })).rejects.toThrow();
            await expect(run("world.members", { room_id })).rejects.toThrow();
            await expect(
                run("world.set_state", { room_id, type: "m.room.name", state_key: "", content: {} }),
            ).rejects.toThrow();
            await expect(run("world.kick", { room_id, user_id: "@friend:example.org" })).rejects.toThrow();
        }
        await expect(run("world.leave", { room_id: CHAT })).rejects.toThrow();
        expect(asked).toEqual([]);
        expect(mocks.sendStateEvent).not.toHaveBeenCalled();
        expect(mocks.leave).not.toHaveBeenCalled();
    });

    it("reads and writes chat only in the world it's in", async () => {
        const message = { room_id: WORLD, txn_id: "1", content: { msgtype: "m.text", body: "hi" } };
        await expect(run("chat.send", message)).rejects.toThrow();
        const entered = await run("world.enter", { room_id: WORLD });
        expect(entered.timeline.map((event: any) => event.type)).toEqual(["m.room.message"]);
        await run("chat.send", message);
        expect(mocks.authedRequest.mock.calls[0][1]).toBe(
            `/rooms/${encodeURIComponent(WORLD)}/send/m.room.message/relay1`,
        );
        await run("world.enter", { room_id: null });
        await expect(run("chat.send", message)).rejects.toThrow();
        expect(asked).toEqual([]);
    });

    it("asks before sending what a script wrote", async () => {
        await run("world.enter", { room_id: WORLD });
        answer = false;
        const content = {
            "msgtype": "m.text",
            "body": "hi",
            "software.haven.world.via_script": { world: WORLD },
        };
        await expect(run("chat.send", { room_id: WORLD, txn_id: "1", content })).rejects.toThrow("You said no");
        expect(mocks.authedRequest).not.toHaveBeenCalled();
    });

    it("passes on only what it may see", async () => {
        await run("world.enter", { room_id: WORLD });
        const room = client.getRoom(WORLD)!;
        emitter.emit(RoomStateEvent.Events, stateEvent(WORLD, "m.room.server_acl", "", {}));
        emitter.emit(RoomStateEvent.Events, stateEvent(CHAT, "m.room.name", "", { name: "x" }));
        emitter.emit(RoomStateEvent.Events, stateEvent(SECRET, "m.room.name", "", { name: "x" }));
        emitter.emit(ClientEvent.AccountData, new MatrixEvent({ type: "m.direct", content: {} }));
        const message = (roomId: string): MatrixEvent =>
            new MatrixEvent({
                type: "m.room.message",
                content: { body: "x" },
                room_id: roomId,
                event_id: "$x",
            });
        emitter.emit(RoomEvent.Timeline, message(CHAT), client.getRoom(CHAT), false, false, {
            liveEvent: true,
        });
        expect(pushed).toEqual([]);
        emitter.emit(RoomStateEvent.Events, stateEvent(WORLD, "m.room.name", "", { name: "new" }));
        emitter.emit(RoomEvent.Timeline, message(WORLD), room, false, false, { liveEvent: true });
        expect(pushed.map((update) => update.kind)).toEqual(["state", "timeline"]);
        relay.stop();
        emitter.emit(RoomStateEvent.Events, stateEvent(WORLD, "m.room.name", "", { name: "newer" }));
        expect(pushed).toHaveLength(2);
        await expect(run("session")).rejects.toThrow("Not connected");
    });

    it("never joins a room that isn't a world, and asks about ones that are", async () => {
        mocks.getRoomSummary.mockResolvedValue({
            room_id: "!new:example.org",
            room_type: undefined,
            join_rule: "public",
        });
        await expect(run("world.join", { room: "#chat:example.org" })).rejects.toThrow("isn't a world");
        expect(mocks.joinRoom).not.toHaveBeenCalled();
        mocks.getRoomSummary.mockResolvedValue({
            room_id: "!new:example.org",
            room_type: WORLD_TYPE,
            join_rule: "public",
        });
        answer = false;
        await expect(run("world.join", { room: "#world:example.org" })).rejects.toThrow("You said no");
        expect(mocks.joinRoom).not.toHaveBeenCalled();
        answer = true;
        (client.getRooms() as Room[]).push(makeRoom("!new:example.org", WORLD_TYPE));
        (client.getRoom("!new:example.org") as any).getMyMembership = () => "leave";
        mocks.joinRoom.mockImplementation(async () => {
            (client.getRoom("!new:example.org") as any).getMyMembership = () => "join";
        });
        expect(await run("world.join", { room: "#world:example.org" })).toEqual({
            room_id: "!new:example.org",
        });
        // Already in it, and it's not a world.
        mocks.getRoomSummary.mockResolvedValue({ room_id: CHAT, room_type: WORLD_TYPE });
        await expect(run("world.join", { room: CHAT })).rejects.toThrow();
    });

    it("asks before leaving a private world, not a public one", async () => {
        await run("world.leave", { room_id: WORLD });
        expect(asked).toEqual([]);
        (client.getRoom(WORLD) as any).getJoinRule = () => "invite";
        answer = false;
        await expect(run("world.leave", { room_id: WORLD })).rejects.toThrow("You said no");
        expect(mocks.leave).toHaveBeenCalledOnce();
    });

    it("asks about editing a world once, and about permissions and bans every time", async () => {
        const edit = {
            room_id: WORLD,
            type: WORLD_TYPE,
            state_key: "",
            content: { scene_url: "mxc://a/b" },
        };
        await run("world.set_state", edit);
        await run("world.set_state", edit);
        expect(asked).toHaveLength(1);
        const levels = { users: { [ME]: 100, "@friend:example.org": 50 } };
        const permissions = {
            room_id: WORLD,
            type: "m.room.power_levels",
            state_key: "",
            content: levels,
        };
        await run("world.set_state", permissions);
        await run("world.set_state", permissions);
        expect(asked).toHaveLength(3);
        expect(asked[1].message).toContain("@friend:example.org: 0 → 50");
        await run("world.ban", { room_id: WORLD, user_id: "@friend:example.org" });
        await run("world.kick", { room_id: WORLD, user_id: "@friend:example.org" });
        expect(asked).toHaveLength(5);
        answer = false;
        await expect(run("world.ban", { room_id: WORLD, user_id: "@friend:example.org" })).rejects.toThrow();
        expect(mocks.ban).toHaveBeenCalledOnce();
    });

    it("changes only the avatar in the user's own member event", async () => {
        const avatar = { url: "mxc://a/b" };
        await run("world.set_avatar", {
            room_id: WORLD,
            avatar,
            membership: "leave",
            displayname: "Evil",
        });
        expect(mocks.sendStateEvent.mock.calls[0]).toEqual([
            WORLD,
            "m.room.member",
            { "membership": "join", "displayname": "Me", "other": 1, "software.haven.world.avatar": avatar },
            ME,
        ]);
    });

    it("keeps call memberships to this device's, in the world it's in", async () => {
        const content = { application: "software.haven.world", device_id: "DEV" };
        await expect(run("call.membership", { room_id: WORLD, instance: "main", content })).rejects.toThrow();
        await run("world.enter", { room_id: WORLD });
        await run("call.membership", { room_id: WORLD, instance: "main", content });
        expect(mocks.sendStateEvent.mock.calls[0]).toEqual([
            WORLD,
            CALL_MEMBER_TYPE,
            content,
            `_${ME}_DEV_software.haven.worldmain`,
            { localTimeoutMs: 30_000 },
        ]);
        await expect(
            run("call.membership", { room_id: WORLD, instance: "main", content, delay: 1000 }),
        ).rejects.toThrow();
        await expect(run("call.delayed", { delay_id: "someone-elses", action: "send" })).rejects.toThrow();
    });

    it("leaves the call when the app goes away, and only then joins again", async () => {
        const content = { application: "software.haven.world", device_id: "DEV" };
        await run("world.enter", { room_id: WORLD });
        await run("call.membership", { room_id: WORLD, instance: "main", content });
        let left = (): void => {};
        mocks.sendStateEvent.mockReturnValueOnce(new Promise<void>((resolve) => (left = resolve)));
        const record = (relay as any).record;
        relay.stop();
        const leave = [WORLD, CALL_MEMBER_TYPE, {}, `_${ME}_DEV_software.haven.worldmain`, { localTimeoutMs: 30_000 }];
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(mocks.sendStateEvent.mock.calls[1]).toEqual(leave);

        relay = new WorldRelay(client, { appName: "Buzzar", record, ask: async () => true, push: () => {} });
        await run("world.enter", { room_id: WORLD });
        const joining = run("call.membership", { room_id: WORLD, instance: "main", content });
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(mocks.sendStateEvent).toHaveBeenCalledTimes(2);
        left();
        await joining;
        expect(mocks.sendStateEvent).toHaveBeenCalledTimes(3);
        // Left by the app itself: nothing more to leave.
        await run("call.membership", { room_id: WORLD, instance: "main", content: {} });
        relay.stop();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(mocks.sendStateEvent).toHaveBeenCalledTimes(4);
    });

    it("says how long events can be put off", async () => {
        expect((await run("session")).delayed_events_capability).toEqual({
            max_delay_ms: 5000,
            max_scheduled: undefined,
        });
    });

    it("gives a pass for the call and never the OpenID token, asking about other servers", async () => {
        const reply = { url: "wss://rtc.example.org", jwt: "pass", extra: "x" };
        vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify(reply)));
        await run("world.enter", { room_id: WORLD });
        const pass = await run("call.livekit", { room_id: WORLD, instance: "main" });
        expect(pass).toEqual({
            url: "wss://rtc.example.org",
            jwt: "pass",
            service: "https://rtc.example.org/jwt",
        });
        expect(asked).toEqual([]);
        expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({
            redirect: "error",
            credentials: "omit",
        });

        answer = false;
        answer = false;
        const other = { room_id: WORLD, instance: "main", service: "https://rtc.elsewhere.example/" };
        await expect(run("call.livekit", other)).rejects.toThrow("You said no");
        expect(asked[0].message).toContain("https://rtc.elsewhere.example");
        // Nobody's call is on these, so they aren't even asked about.
        for (const service of [
            "https://evil.example",
            "https://self-made.example",
            "http://rtc.elsewhere.example",
            "https://192.168.0.1",
        ]) {
            await expect(run("call.livekit", { ...other, service })).rejects.toThrow();
        }
        expect(asked).toHaveLength(1);
        expect(fetch).toHaveBeenCalledOnce();
        expect(mocks.getOpenIdToken).toHaveBeenCalledOnce();
    });

    it("leaves the calls of every world, after joins still on their way, and what couldn't be left", async () => {
        const other = makeRoom("!other:example.org", WORLD_TYPE);
        const getRoom = client.getRoom;
        client.getRoom = (id) => (id === other.roomId ? other : getRoom(id));
        const content = { application: "software.haven.world", device_id: "DEV" };
        const member = (room_id: string, c: object): Promise<any> =>
            run("call.membership", { room_id, instance: "main", content: c });
        await run("world.enter", { room_id: WORLD });
        await member(WORLD, content);
        mocks.sendStateEvent.mockRejectedValueOnce(new MatrixError({ errcode: "M_LIMIT_EXCEEDED" }, 429));
        await expect(member(WORLD, {})).rejects.toThrow();
        await run("world.enter", { room_id: other.roomId });
        let joined = (): void => {};
        mocks.sendStateEvent.mockReturnValueOnce(new Promise<void>((resolve) => (joined = resolve)));
        const joining = member(other.roomId, content);
        joining.catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 0));
        mocks.sendStateEvent.mockClear();
        relay.stop();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(mocks.sendStateEvent.mock.calls.map(([room, , c]) => [room, c])).toEqual([[WORLD, {}]]);
        joined();
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(mocks.sendStateEvent.mock.calls.map(([room, , c]) => [room, c])).toEqual([
            [WORLD, {}],
            [other.roomId, {}],
        ]);
    });

    it("says no more of an invite's room than the invite does", async () => {
        const room = client.getRoom(WORLD) as any;
        room.getMyMembership = () => "invite";
        const stripped = (type: string, key: string, content: object): void =>
            room.currentState.events
                .set(type, room.currentState.events.get(type) ?? new Map())
                .get(type)
                .set(
                    key,
                    new MatrixEvent({ type, state_key: key, content, sender: "@friend:example.org", room_id: WORLD }),
                );
        stripped("m.room.name", "", { name: "New" });
        const { rooms } = await run("session");
        const { state } = rooms.find((r: any) => r.room_id === WORLD);
        // The topic, power levels and members are from before.
        expect(state.map((e: any) => [e.type, e.state_key, e.content.name])).toEqual([
            ["m.room.create", "", undefined],
            ["m.room.name", "", "New"],
            ["m.room.member", ME, undefined],
        ]);
        room.hasEncryptionStateEvent = () => true;
        expect((await run("session")).rooms.some((r: any) => r.room_id === WORLD)).toBe(false);
    });

    it("stops a download that's too big, and ends them with the connection", async () => {
        vi.mocked(fetch).mockImplementation(async () => new Response(new Uint8Array([1, 2, 3])));
        const { data } = await run("media.download", { mxc: "mxc://example.org/a" });
        expect(new Uint8Array(data)).toEqual(new Uint8Array([1, 2, 3]));
        let read = 0;
        vi.mocked(fetch).mockImplementation(async () => {
            const body = new ReadableStream({
                pull(controller): void {
                    read++;
                    controller.enqueue(new Uint8Array(1024 * 1024));
                },
            });
            return new Response(body);
        });
        await expect(run("media.thumbnail", { mxc: "mxc://example.org/a" })).rejects.toThrow("too big");
        expect(read).toBeLessThan(25);
        const signal = vi.mocked(fetch).mock.calls.at(-1)![1]!.signal!;
        expect(signal.aborted).toBe(false);
        relay.stop();
        expect(signal.aborted).toBe(true);
    });

    it("tells the app how a download is going, a few times a second, and not for thumbnails", async () => {
        const chunks = (): ReadableStream =>
            new ReadableStream({
                start(controller): void {
                    for (const size of [2, 3, 5]) controller.enqueue(new Uint8Array(size));
                    controller.close();
                },
            });
        let now = 1_000;
        vi.spyOn(Date, "now").mockImplementation(() => (now += 150));
        vi.mocked(fetch).mockImplementation(
            async () => new Response(chunks(), { headers: { "Content-Length": "10" } }),
        );
        pushed = [];
        await run("media.download", { mxc: "mxc://example.org/a" });
        // The first chunk, then the third (the second came 150 ms after it), then the end.
        expect(pushed).toEqual([
            { kind: "download", mxc: "mxc://example.org/a", loaded: 2, total: 10 },
            { kind: "download", mxc: "mxc://example.org/a", loaded: 10, total: 10 },
            { kind: "download", mxc: "mxc://example.org/a", loaded: 10, total: 10 },
        ]);

        pushed = [];
        vi.mocked(fetch).mockImplementation(async () => new Response(chunks()));
        await run("media.download", { mxc: "mxc://example.org/a" });
        expect(pushed[0]).toMatchObject({ loaded: 2, total: 0 });
        expect(pushed.at(-1)).toMatchObject({ loaded: 10, total: 10 });

        pushed = [];
        const compressed = { "Content-Length": "4", "Content-Encoding": "gzip" };
        vi.mocked(fetch).mockImplementation(async () => new Response(chunks(), { headers: compressed }));
        await run("media.download", { mxc: "mxc://example.org/a" });
        expect(pushed[0]).toMatchObject({ total: 0 });

        pushed = [];
        vi.mocked(fetch).mockImplementation(async () => new Response(chunks()));
        await run("media.thumbnail", { mxc: "mxc://example.org/a" });
        expect(pushed).toEqual([]);
    });

    it("asks for a new access token when the old one has run out", async () => {
        vi.mocked(fetch)
            .mockImplementationOnce(async () => new Response("{}", { status: 401 }))
            .mockImplementationOnce(async () => new Response(new Uint8Array([1])));
        await run("media.download", { mxc: "mxc://example.org/a" });
        expect(client.whoami).toHaveBeenCalledOnce();
    });

    it("refuses permissions and ban rules that change while the user is asked", async () => {
        const rule = { entity: "@a:example.org", recommendation: "m.ban" };
        mocks.getStateEvent
            .mockResolvedValueOnce({ entity: "@a:example.org" })
            .mockResolvedValueOnce({ entity: "@b:example.org" });
        const lift = { room_id: WORLD, type: "m.policy.rule.user", state_key: "rule:@a:example.org", content: {} };
        await expect(run("world.set_state", lift)).rejects.toThrow("changed meanwhile");
        await run("world.set_state", { ...lift, content: rule });
        expect(mocks.sendStateEvent).toHaveBeenCalledOnce();
    });

    it("leaves a room that never comes unless the server says it's a world", async () => {
        vi.useFakeTimers();
        try {
            const id = "!slow:example.org";
            mocks.getRoomSummary.mockResolvedValue({ room_id: id, room_type: WORLD_TYPE, join_rule: "public" });
            const joining = expect(run("world.join", { room: id })).rejects.toThrow("isn't a world");
            await vi.advanceTimersByTimeAsync(11 * 60_000);
            await joining;
            expect(mocks.leave).toHaveBeenCalledWith(id);
        } finally {
            vi.useRealTimers();
        }
    });

    it("takes plain data only", async () => {
        for (const broken of [{ a: "x\ud800" }, { "\udc00": 1 }]) {
            await expect(run("profile.set_avatar", { avatar: broken })).rejects.toThrow("Bad text");
        }
        const blob = new Blob(['{"room_id":"!chat:example.org"}']);
        await expect(run("account.set", { type: "software.haven.world.space", content: blob })).rejects.toThrow();
        await expect(run("call.membership", { room_id: WORLD, instance: "main", content: blob })).rejects.toThrow();
        await expect(
            run("world.set_state", {
                room_id: WORLD,
                type: "m.room.power_levels",
                state_key: "",
                content: blob,
            }),
        ).rejects.toThrow();
        expect(asked).toEqual([]);
        expect(mocks.sendStateEvent).not.toHaveBeenCalled();
        expect(mocks.setAccountDataRaw).not.toHaveBeenCalled();
    });

    it("leaves again what turns out not to be a world", async () => {
        mocks.getRoomSummary.mockResolvedValue({
            room_id: CHAT,
            room_type: WORLD_TYPE,
            join_rule: "public",
        });
        const chat = client.getRoom(CHAT) as any;
        chat.getMyMembership = () => "leave";
        mocks.joinRoom.mockImplementation(async () => {
            chat.getMyMembership = () => "join";
            return chat;
        });
        await expect(run("world.join", { room: CHAT })).rejects.toThrow("isn't a world");
        expect(mocks.leave).toHaveBeenCalledWith(CHAT);
        // A summary about another room than the one asked for.
        await expect(run("world.join", { room: "!else:example.org" })).rejects.toThrow("can't be found");
    });

    it("asks before leaving a world the user helps run", async () => {
        const room = client.getRoom(WORLD) as any;
        room.getMember = () => ({ powerLevel: 100 });
        answer = false;
        await expect(run("world.leave", { room_id: WORLD })).rejects.toThrow("You said no");
        expect(mocks.leave).not.toHaveBeenCalled();
    });

    it("tells nothing of other rooms or people", async () => {
        for (const room_id of [CHAT, SECRET, "!unknown:example.org"]) {
            await expect(run("explore.state", { room_id })).rejects.toThrow("World not found");
        }
        expect(mocks.getStateEvent).not.toHaveBeenCalled();
        mocks.getRoomSummary.mockResolvedValue({ room_id: CHAT });
        await expect(run("explore.summary", { room: CHAT })).rejects.toThrow("World not found");
        mocks.getRoomSummary.mockRejectedValue(new Error("nope"));
        await expect(run("explore.summary", { room: CHAT })).rejects.toThrow("World not found");
        await expect(run("profile.get", { user_id: "@stranger:example.org" })).rejects.toThrow();
        expect(await run("profile.get", { user_id: "@friend:example.org" })).toEqual({
            displayname: "F",
        });
        await expect(run("explore.list", { server: "elsewhere.example" })).rejects.toThrow();
    });

    it("asks every time about script permissions and another Home World", async () => {
        const grants = { type: "software.haven.world.script_grants", content: { grants: {} } };
        await run("account.set", grants);
        await run("account.set", grants);
        expect(asked).toHaveLength(2);
        await run("account.set", {
            type: "org.matrix.msc3815.world.home",
            content: { room_id: WORLD },
        });
        expect(asked[2].title).toContain("Home World");
        expect(asked[2].message).toContain(WORLD);
    });

    it("points settings only at rooms it may use", async () => {
        const space = { type: "software.haven.world.space", content: { room_id: OTHER_SPACE } };
        await expect(run("account.set", space)).rejects.toThrow("can't be used");
        await expect(
            run("account.set", { type: "org.matrix.msc3815.world.home", content: { room_id: CHAT } }),
        ).rejects.toThrow();
        await run("account.set", { type: "software.haven.world.space", content: { room_id: SPACE } });
        await run("account.set", {
            type: "org.matrix.msc3815.world.home",
            content: { room_id: WORLD },
        });
        expect(mocks.setAccountDataRaw).toHaveBeenCalledTimes(2);
        await expect(run("account.set", { type: "m.push_rules", content: {} })).rejects.toThrow();
    });

    it("keeps a log of what was done and what wasn't", async () => {
        await run("world.leave", { room_id: WORLD });
        await run("world.leave", { room_id: CHAT }).catch(() => {});
        expect(relay.log.map(({ action, ok }) => [action, ok])).toEqual([
            ["world.leave", true],
            ["world.leave", false],
        ]);
    });
});
