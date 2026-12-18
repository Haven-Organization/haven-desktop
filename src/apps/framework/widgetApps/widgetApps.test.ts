// @vitest-environment happy-dom
// Haven: widgets added to the user's apps - what's stored, widgets from old links, their rooms,
// following changes to the copy they came from, and what Element runs for them.
import { EventEmitter } from "events";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ClientEvent, KnownMembership, type MatrixClient, MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";

import { PINNED_APPS_EVENT_TYPE } from "../pinnedApps";
import { getAppSettings, setAppSettings } from "../appSettings";
import {
    addWidgetApp,
    updateWidgetApp,
    addWidgetToRoom,
    canAddWidgetToRoom,
    contentForRoom,
    findWidgetAppFor,
    getWidgetAppEntries,
    goToRoomLabel,
    LEGACY_WIDGET_TYPE,
    newWidgetAppId,
    OLD_WIDGET_APPS_EVENT_TYPE,
    removeWidgetApp,
    WIDGET_TYPE,
    widgetAppRoomId,
} from "./widgetApps";
import { needsRoom, typeWithoutRoom, widgetIdentity, widgetTemplate } from "./widgetTemplate";
import { acceptWidgetUpdate, followWidgetUpdate, ignoreWidgetUpdate, widgetUpdateToAsk } from "./widgetUpdates";
import { getWidgetAppStatus } from "./widgetAppStatus";
import { findOwnRemovals, isOwnRemoval } from "./useWidgetAppsWatcher";
import { runningWidgetApp, widgetToRun } from "./runningWidget";
import { CHOOSE_ROOM_ACTION, hookWidgetApp } from "./widgetMessagingHooks";

const { asked } = vi.hoisted(() => ({ asked: vi.fn() }));
vi.mock("./manageWidget", () => ({ askRoomForRunningWidget: asked }));

const ME = "@me:example.org";
const BRIDGE = "@bridge:example.org";
const ROOM_ID = "!room:example.org";
const OTHER_ID = "!other:example.org";
const WIDGET_ID = "fediverse-bridge-1f30";
const TEMPLATE = "https://bridge.example.org/widget?user=$matrix_user_id&room=$matrix_room_id&theme=$theme";
const CONTENT = { type: "m.custom", url: `${TEMPLATE}&widgetId=${WIDGET_ID}`, name: "Fediverse Bridge" };

interface FakeRoom {
    room: Room;
    set(content: object, opts?: { sender?: string; id?: string; key?: string; type?: string; prev?: object }): void;
    canSend: Set<string>;
    membership: string;
}

function makeRoom(roomId = ROOM_ID): FakeRoom {
    const state = new Map<string, MatrixEvent>();
    const fake: FakeRoom = {
        canSend: new Set(),
        membership: KnownMembership.Join,
        set: (content, { sender = BRIDGE, id = "$widget", key = WIDGET_ID, type = LEGACY_WIDGET_TYPE, prev } = {}) => {
            state.set(
                `${type}|${key}`,
                new MatrixEvent({
                    type,
                    state_key: key,
                    content,
                    sender,
                    room_id: roomId,
                    event_id: id,
                    unsigned: prev ? { prev_content: prev } : {},
                } as never),
            );
        },
        room: {
            roomId,
            name: `Room ${roomId}`,
            getMyMembership: () => fake.membership,
            currentState: {
                getStateEvents: (type: string, key?: string) =>
                    key === undefined
                        ? [...state].filter(([k]) => k.startsWith(`${type}|`)).map(([, ev]) => ev)
                        : (state.get(`${type}|${key}`) ?? null),
                maySendStateEvent: (type: string) => fake.canSend.has(type),
            },
        } as unknown as Room,
    };
    return fake;
}

type TestClient = MatrixClient & { sendStateEvent: ReturnType<typeof vi.fn> };

function makeClient(rooms: Room[]): TestClient {
    const emitter = new EventEmitter();
    const accountData = new Map<string, MatrixEvent>();
    return Object.assign(emitter, {
        getUserId: () => ME,
        getSafeUserId: () => ME,
        getRoom: (id: string) => rooms.find((r) => r.roomId === id) ?? null,
        getAccountData: (type: string) => accountData.get(type),
        setAccountData: async (type: string, content: object) => {
            const ev = new MatrixEvent({ type, content: JSON.parse(JSON.stringify(content)) });
            accountData.set(type, ev);
            emitter.emit(ClientEvent.AccountData, ev);
            return {};
        },
        sendStateEvent: vi.fn().mockResolvedValue({ event_id: "$new" }),
    }) as unknown as TestClient;
}

const pinned = (client: MatrixClient): string[] =>
    client.getAccountData(PINNED_APPS_EVENT_TYPE as never)?.getContent()?.pinned ?? [];

describe("widgetTemplate", () => {
    it.each([
        [`${TEMPLATE}&widgetId=abc`, TEMPLATE],
        ["https://w.example/?widgetId=abc&a=1", "https://w.example/?a=1"],
        ["https://w.example/?widgetId=abc", "https://w.example/"],
        ["https://w.example/?a=1&widgetId=abc#/x?widgetId=1", "https://w.example/?a=1#/x?widgetId=1"],
        ["https://w.example/path", "https://w.example/path"],
        ["https://w.example/?myWidgetId=1", "https://w.example/?myWidgetId=1"],
    ])("of %s", (url, template) => {
        expect(widgetTemplate(url)).toBe(template);
    });

    it("is the same widget whatever placeholders a copy asks for", () => {
        const bundled = "https://w.example/widget?matrix_user_id=$matrix_user_id&theme=$theme";
        const roomCopy =
            "https://w.example/widget?matrix_user_id=$matrix_user_id&matrix_room_id=$matrix_room_id&theme=$theme&widgetId=x";
        expect(widgetIdentity(roomCopy)).toBe(widgetIdentity(bundled));
        expect(widgetIdentity("https://w.example/widget?b=2&a=1")).toBe(
            widgetIdentity("https://w.example/widget?a=1&b=2"),
        );
        expect(widgetIdentity("https://w.example/widget?a=1")).not.toBe(widgetIdentity("https://w.example/widget?a=2"));
        expect(widgetIdentity("https://w.example/widget")).not.toBe(widgetIdentity("https://w.example/other"));
        expect(widgetIdentity("https://w.example/widget#/a")).not.toBe(widgetIdentity("https://w.example/widget#/b"));
    });

    it("knows which widgets need a room, and what others run as without one", () => {
        expect(needsRoom({ type: "jitsi" })).toBe(true);
        expect(needsRoom({ type: "m.custom" })).toBe(false);
        expect(typeWithoutRoom("m.stickerpicker")).toBe("m.custom");
        expect(typeWithoutRoom("m.etherpad")).toBe("m.etherpad");
    });
});

describe("widget apps", () => {
    let home: FakeRoom;
    let other: FakeRoom;
    let client: TestClient;

    beforeEach(() => {
        asked.mockReset();
        home = makeRoom();
        other = makeRoom(OTHER_ID);
        home.set(CONTENT);
        home.set(CONTENT, { type: WIDGET_TYPE });
        client = makeClient([home.room, other.room]);
    });

    const add = async () => {
        await addWidgetApp(client, home.room, WIDGET_ID);
        return getWidgetAppEntries(client)[0];
    };

    it("stores the widget without what's particular to its room, and pins it", async () => {
        const entry = await add();
        expect(entry).toMatchObject({
            id: await newWidgetAppId(TEMPLATE),
            content: { ...CONTENT, url: TEMPLATE },
            sender: BRIDGE,
            linked: { roomId: ROOM_ID, widgetId: WIDGET_ID },
            stateTypes: [LEGACY_WIDGET_TYPE, WIDGET_TYPE],
        });
        expect(pinned(client)).toEqual([entry.id]);
    });

    it("keeps the live copy of a bundled widget apart, and remembers it", async () => {
        await addWidgetApp(client, home.room, WIDGET_ID, true);
        const entry = getWidgetAppEntries(client)[0];
        expect(entry.keepSeparate).toBe(true);
        await updateWidgetApp(client, entry.id, { defaultRoomId: OTHER_ID });
        expect(getWidgetAppEntries(client)[0]).toMatchObject({ keepSeparate: true, defaultRoomId: OTHER_ID });
        expect((await add()).keepSeparate).toBeUndefined();
    });

    it("is the same app for every room's copy", async () => {
        const entry = await add();
        const copy = {
            roomId: OTHER_ID,
            widgetId: "fediverse-bridge-9999",
            url: `${TEMPLATE}&widgetId=fediverse-bridge-9999`,
        };
        expect(findWidgetAppFor([entry], copy)).toBe(entry);
        expect(findWidgetAppFor([entry], { ...copy, url: "https://else.example" })).toBeUndefined();
    });

    it("starts in its room when its URL says the room, and without one otherwise", async () => {
        expect(widgetAppRoomId(client, await add())).toBe(ROOM_ID);
        home.set({ ...CONTENT, url: "https://pad.example/" }, { key: "pad" });
        await addWidgetApp(client, home.room, "pad");
        expect(widgetAppRoomId(client, getWidgetAppEntries(client)[1])).toBeNull();
    });

    it("runs where the user says, none included", async () => {
        const entry = await add();
        await setAppSettings(client, entry.id, { roomId: null });
        expect(widgetAppRoomId(client, entry)).toBeNull();
        expect(getWidgetAppStatus(client, entry)).toEqual({ kind: "available", room: null });
        await setAppSettings(client, entry.id, { roomId: OTHER_ID });
        expect(getWidgetAppStatus(client, entry)).toMatchObject({ kind: "removed", room: other.room });
        other.set({ ...CONTENT, url: `${TEMPLATE}&widgetId=x` }, { key: "x" });
        expect(getWidgetAppStatus(client, entry)).toEqual({ kind: "available", room: other.room });
        other.membership = KnownMembership.Leave;
        expect(getWidgetAppStatus(client, entry).kind).toBe("left");
    });

    it("needs a room when it's a call", async () => {
        home.set({ ...CONTENT, type: "jitsi", url: "https://call.example/" }, { key: "call" });
        await addWidgetApp(client, home.room, "call");
        expect(getWidgetAppStatus(client, getWidgetAppEntries(client)[0])).toEqual({ kind: "needsRoom" });
    });

    it("removes the app, its pin and its settings", async () => {
        const entry = await add();
        await setAppSettings(client, entry.id, { roomId: OTHER_ID });
        await removeWidgetApp(client, entry.id);
        expect(getWidgetAppEntries(client)).toEqual([]);
        expect(pinned(client)).toEqual([]);
        expect(getAppSettings(client, entry.id).roomId).toBeUndefined();
    });

    it("keeps the ids and rooms of old links", async () => {
        await client.setAccountData(
            OLD_WIDGET_APPS_EVENT_TYPE as never,
            {
                widgets: [
                    {
                        room_id: ROOM_ID,
                        widget_id: WIDGET_ID,
                        room_name: "Old",
                        state_types: [LEGACY_WIDGET_TYPE],
                        content: CONTENT,
                        sender: BRIDGE,
                    },
                ],
            } as never,
        );
        const [entry] = getWidgetAppEntries(client);
        expect(entry).toMatchObject({ id: `widget:${ROOM_ID}/${WIDGET_ID}`, content: { url: TEMPLATE } });
        expect(widgetAppRoomId(client, entry)).toBe(ROOM_ID);
        expect(getWidgetAppStatus(client, entry).kind).toBe("available");
        // Stored without its widget id too, once the list is.
        other.set({ ...CONTENT, url: "https://pad.example/" }, { key: "pad" });
        await addWidgetApp(client, other.room, "pad");
        const stored = client.getAccountData("software.haven.apps.widgets" as never)!.getContent().widgets;
        expect(stored[0].content.url).toBe(TEMPLATE);
    });

    describe("in other rooms", () => {
        it("can be added where the user may send each of its state types", async () => {
            const entry = await add();
            other.canSend.add(LEGACY_WIDGET_TYPE);
            expect(canAddWidgetToRoom(client, other.room, entry)).toBe(false);
            other.canSend.add(WIDGET_TYPE);
            expect(canAddWidgetToRoom(client, other.room, entry)).toBe(true);
        });

        it("is added under an id of its own there, or its own id back home", async () => {
            const entry = await add();
            await addWidgetToRoom(client, other.room, entry);
            expect(client.sendStateEvent).toHaveBeenCalledTimes(2);
            const [roomId, , content, key] = client.sendStateEvent.mock.calls[0];
            expect(roomId).toBe(OTHER_ID);
            expect(key).not.toBe(WIDGET_ID);
            expect(content.url).toBe(`${TEMPLATE}&widgetId=${key}`);
            await addWidgetToRoom(client, home.room, entry);
            expect(client.sendStateEvent.mock.calls[2][3]).toBe(WIDGET_ID);
        });

        it("puts the widget id before a URL's fragment", async () => {
            const entry = { ...(await add()), content: { ...CONTENT, url: "https://w.example/#/page" } };
            expect(contentForRoom(entry, "x").url).toBe("https://w.example/?widgetId=x#/page");
        });
    });

    describe("changes to the copy it came from", () => {
        it("are taken from the same account and site", async () => {
            const entry = await add();
            home.set({ ...CONTENT, name: "Renamed" }, { id: "$2" });
            await followWidgetUpdate(client, entry);
            expect(getWidgetAppEntries(client)[0].content.name).toBe("Renamed");
        });

        it.each([
            ["another account", CONTENT.url, "@someone:example.org"],
            ["another site", "https://elsewhere.example/widget", BRIDGE],
        ])("are asked about from %s", async (_, url, sender) => {
            const entry = await add();
            home.set({ ...CONTENT, name: "Swapped", url }, { id: "$2", sender });
            await followWidgetUpdate(client, entry);
            expect(getWidgetAppEntries(client)[0].content).toEqual(entry.content);
            const update = widgetUpdateToAsk(client, entry)!;
            expect(update).toMatchObject({ sender });

            await ignoreWidgetUpdate(client, entry, update);
            expect(widgetUpdateToAsk(client, entry)).toBeUndefined();
            await acceptWidgetUpdate(client, entry, update);
            expect(getWidgetAppEntries(client)[0].content.name).toBe("Swapped");
        });

        it("aren't a widget id changing, nor the widget going away", async () => {
            const entry = await add();
            home.set({ ...CONTENT, url: `${TEMPLATE}&widgetId=other` }, { id: "$2", sender: "@someone:example.org" });
            expect(widgetUpdateToAsk(client, entry)).toBeUndefined();
            home.set({}, { id: "$3", sender: "@someone:example.org" });
            expect(widgetUpdateToAsk(client, entry)).toBeUndefined();
        });
    });

    it("goes on without its room when the user removes the widget there themselves", async () => {
        await add();
        home.set({}, { sender: "@someone:example.org", prev: CONTENT });
        expect(findOwnRemovals(client)).toEqual([]);
        home.set({}, { sender: ME, prev: CONTENT });
        expect(findOwnRemovals(client)).toEqual([getWidgetAppEntries(client)[0].id]);
        expect(isOwnRemoval(null, ME)).toBe(false);
    });

    describe("run", () => {
        it("has an id for each room, and isn't taken for one of Element's own", async () => {
            const entry = await add();
            const there = widgetToRun(entry, ROOM_ID, ME);
            const elsewhere = widgetToRun(entry, OTHER_ID, ME);
            const nowhere = widgetToRun(entry, null, ME);
            expect(new Set([there.id, elsewhere.id, nowhere.id]).size).toBe(3);
            expect(there.url).toBe(TEMPLATE);
            expect(there.eventId).toBeDefined();
            expect(nowhere.roomId).toBeUndefined();
            expect(runningWidgetApp(nowhere)).toEqual({ appId: entry.id, roomId: null });
            expect(entry.content).not.toHaveProperty("id");
        });

        it("isn't something a room's widget can claim to be", async () => {
            const entry = await add();
            expect(runningWidgetApp({ ...widgetToRun(entry, null, ME) })).toBeUndefined();
        });

        it("asks for a room when it uses one it hasn't got, once, or when it says so", async () => {
            const api = Object.assign(new EventEmitter(), { transport: { reply: vi.fn() } });
            hookWidgetApp(client, api as never, { appId: "app", roomId: null });
            const send = (action: string, data: object): CustomEvent => {
                const ev = new CustomEvent(`action:${action}`, { detail: { data }, cancelable: true });
                api.emit(`action:${action}`, ev);
                return ev;
            };
            send("send_event", { room_id: ROOM_ID });
            send("get_openid", {});
            await new Promise((resolve) => setTimeout(resolve));
            expect(asked).not.toHaveBeenCalled();
            expect(send("send_event", {}).defaultPrevented).toBe(false);
            send("org.matrix.msc2876.read_events", {});
            await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
            expect(send(CHOOSE_ROOM_ACTION, {}).defaultPrevented).toBe(true);
            await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
            expect(api.transport.reply).toHaveBeenCalledTimes(1);
        });

        it("isn't asked when it has a room, unless it says so", async () => {
            const api = Object.assign(new EventEmitter(), { transport: { reply: vi.fn() } });
            hookWidgetApp(client, api as never, { appId: "app", roomId: ROOM_ID });
            expect(api.listenerCount("action:send_event")).toBe(0);
            expect(api.listenerCount(`action:${CHOOSE_ROOM_ACTION}`)).toBe(1);
        });
    });

    it("labels the way to its room", () => {
        expect(goToRoomLabel("Games")).toBe("Go to Games");
        expect(goToRoomLabel("x".repeat(40))).toBe("Go to room");
    });
});
