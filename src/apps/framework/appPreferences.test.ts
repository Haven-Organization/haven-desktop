// @vitest-environment happy-dom
// Haven: the user's own choices about their apps (Settings > Apps) - turning apps off, hiding
// single apps - and the confirmation for removing an app they added from a room.
import { EventEmitter } from "events";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ClientEvent, type MatrixClient, MatrixEvent } from "matrix-js-sdk/src/matrix";

const { peg, bundled, host } = vi.hoisted(() => ({
    peg: { client: null as unknown },
    bundled: { list: [] as unknown[] },
    host: { offByDefault: false },
}));
vi.mock("../../../element-web/apps/web/src/MatrixClientPeg", () => ({ MatrixClientPeg: { get: () => peg.client } }));
// A host config allowing everything.
vi.mock("./config", async (original) => ({
    ...(await original<object>()),
    isAppEnabled: () => true,
    getBundledAppsConfig: () => bundled.list,
    appsOffByDefault: () => host.offByDefault,
}));

import {
    APP_PREFERENCES_EVENT_TYPE,
    getAppPreferences,
    isAppShownByUser,
    setAppHidden,
    setAppsDisabled,
} from "./appPreferences";
import { getAllApps, getLaunchableApps } from "./registry";
import { removeFromAppsDescription, getRemovableAppKind } from "./removeFromApps";
import { OLD_WIDGET_APPS_EVENT_TYPE } from "./widgetApps/widgetApps";
import { OLD_GAME_APPS_EVENT_TYPE } from "./gameApps/gameApps";

/** A client whose account data writes echo straight back, as the homeserver's would. */
function makeClient(): MatrixClient {
    const emitter = new EventEmitter();
    const accountData = new Map<string, MatrixEvent>();
    const echo = (type: string, content: object): void => {
        const ev = new MatrixEvent({ type, content });
        accountData.set(type, ev);
        emitter.emit(ClientEvent.AccountData, ev);
    };
    const write = async (type: string, content: object): Promise<object> => {
        echo(type, content);
        return {};
    };
    return Object.assign(emitter, {
        getUserId: () => "@me:example.org",
        getRoom: () => null,
        getAccountData: (type: string) => accountData.get(type),
        setAccountData: write,
        setAccountDataRaw: write,
        echo,
    }) as unknown as MatrixClient;
}

const WIDGET = {
    room_id: "!games:example.org",
    widget_id: "nostr-games",
    room_name: "Nostr Games",
    state_types: ["im.vector.modular.widgets"],
    content: { type: "m.custom", url: "https://bridge.example.org/", name: "Game hub" },
    sender: "@bridge:example.org",
};
const GAME = {
    room_id: "!fun:example.org",
    event_id: "$shared",
    game_id: "abc",
    name: "Chess",
    room_name: "Fun room",
};

describe("app preferences", () => {
    let client: MatrixClient;

    beforeEach(() => {
        client = makeClient();
        peg.client = client;
        host.offByDefault = false;
    });

    it("shows everything until the user says otherwise", () => {
        expect(getAppPreferences(client)).toEqual({ disabled: false, hidden: [] });
        expect(isAppShownByUser(client, "social")).toBe(true);
    });

    it("hides and shows single apps", async () => {
        await setAppHidden(client, "social", true);
        expect(isAppShownByUser(client, "social")).toBe(false);
        await setAppHidden(client, "social", false);
        expect(isAppShownByUser(client, "social")).toBe(true);
    });

    it("turning apps off hides every app, and keeps which ones were hidden", async () => {
        await setAppHidden(client, "social", true);
        await setAppsDisabled(client, true);
        expect(isAppShownByUser(client, "other")).toBe(false);
        await setAppsDisabled(client, false);
        expect(getAppPreferences(client)).toEqual({ disabled: false, hidden: ["social"] });
    });

    it("starts with apps off when the host says so, until the user turns them on", async () => {
        host.offByDefault = true;
        expect(getAppPreferences(client).disabled).toBe(true);
        expect(isAppShownByUser(client, "social")).toBe(false);

        // Hiding an app isn't a choice about apps being on: the host's default still applies.
        await setAppHidden(client, "social", true);
        expect(client.getAccountData(APP_PREFERENCES_EVENT_TYPE as never)?.getContent()).toEqual({
            hidden: ["social"],
        });
        expect(getAppPreferences(client).disabled).toBe(true);

        await setAppsDisabled(client, false);
        expect(getAppPreferences(client)).toEqual({ disabled: false, hidden: ["social"] });
        expect(isAppShownByUser(client, "other")).toBe(true);
    });

    it("shows a choice at once, without waiting for sync to echo it back", async () => {
        host.offByDefault = true;
        let echoLater!: () => void;
        (client as unknown as { setAccountDataRaw: unknown }).setAccountDataRaw = async (
            type: string,
            content: object,
        ) => {
            echoLater = () => (client as unknown as { echo(t: string, c: object): void }).echo(type, content);
            return {};
        };
        await setAppsDisabled(client, false);
        expect(getAppPreferences(client).disabled).toBe(false);
        echoLater();
        expect(getAppPreferences(client).disabled).toBe(false);
    });

    it("goes back to what the server has when saving fails", async () => {
        host.offByDefault = true;
        (client as unknown as { setAccountDataRaw: unknown }).setAccountDataRaw = vi
            .fn()
            .mockRejectedValue(new Error("offline"));
        await expect(setAppsDisabled(client, false)).rejects.toThrow("offline");
        expect(getAppPreferences(client).disabled).toBe(true);
    });

    it("takes another device's later change over its own saved one", async () => {
        await setAppsDisabled(client, true);
        (client as unknown as { echo(t: string, c: object): void }).echo(APP_PREFERENCES_EVENT_TYPE, {
            disabled: false,
            hidden: ["social"],
        });
        expect(getAppPreferences(client)).toEqual({ disabled: false, hidden: ["social"] });
    });

    it("keeps fields it doesn't know about", async () => {
        await client.setAccountData(APP_PREFERENCES_EVENT_TYPE as never, { future: 1 } as never);
        await setAppsDisabled(client, true);
        expect(client.getAccountData(APP_PREFERENCES_EVENT_TYPE as never)?.getContent()).toEqual({
            future: 1,
            disabled: true,
            hidden: [],
        });
    });

    describe("in the registry", () => {
        beforeEach(async () => {
            await client.setAccountData(OLD_WIDGET_APPS_EVENT_TYPE as never, { widgets: [WIDGET] } as never);
            await client.setAccountData(OLD_GAME_APPS_EVENT_TYPE as never, { games: [GAME] } as never);
        });

        const ids = (apps: { id: string }[]): string[] => apps.map((a) => a.id);
        const widgetId = `widget:${WIDGET.room_id}/${WIDGET.widget_id}`;
        const gameId = `game:${GAME.room_id}/${GAME.event_id}`;

        it("lists built-in apps, widgets and games", () => {
            expect(ids(getLaunchableApps())).toEqual(["social", widgetId, gameId]);
        });

        it("lists what the host bundles before what the user added", () => {
            bundled.list = [
                { id: "hub", type: "widget", name: "Hub", url: "https://hub.example.org/?room=$matrix_room_id" },
                { id: "go", type: "game", name: "Go", url: "games/go.xdc" },
            ];
            try {
                expect(ids(getLaunchableApps())).toEqual(["social", "bundled:hub", widgetId, "bundled:go", gameId]);
                expect(getRemovableAppKind(client, "bundled:hub")).toBeUndefined();
                expect(getAllApps().filter((app) => !!app.SettingsComponent)).toHaveLength(5);
            } finally {
                bundled.list = [];
            }
        });

        it("leaves hidden apps out of what can be launched, but not out of Settings", async () => {
            await setAppHidden(client, widgetId, true);
            expect(ids(getLaunchableApps())).toEqual(["social", gameId]);
            expect(ids(getAllApps())).toEqual(["social", widgetId, gameId]);
        });

        it("launches nothing while apps are turned off", async () => {
            await setAppsDisabled(client, true);
            expect(getLaunchableApps()).toEqual([]);
            expect(getAllApps()).toHaveLength(3);
        });

        it("says where a removed app stays available", () => {
            expect(getRemovableAppKind(client, "social")).toBeUndefined();
            expect(removeFromAppsDescription(client, "social", "Social")).toBeUndefined();
            expect(removeFromAppsDescription(client, widgetId, "Game hub")).toContain("from Nostr Games's extensions");
            expect(removeFromAppsDescription(client, gameId, "Chess")).toContain(
                "from the message it was shared in, in Fun room",
            );
        });
    });
});
