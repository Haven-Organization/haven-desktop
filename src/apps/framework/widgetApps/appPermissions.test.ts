// @vitest-environment happy-dom
// Haven: the answers a widget app remembered, as its page in Settings > Apps finds and forgets them.
import { beforeEach, describe, expect, it } from "vitest";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { WidgetKind } from "matrix-widget-api";
import { stubClient } from "test-utils";

import { ElementWidget } from "../../../../element-web/apps/web/src/stores/widgets/WidgetMessaging";
import { OIDCState } from "../../../../element-web/apps/web/src/stores/widgets/WidgetPermissionStore";
import { SDKContextClass } from "../../../../element-web/apps/web/src/contexts/SDKContextClass";
import { forgetForApp, rememberedForApp } from "./appPermissions";
import { widgetToRun } from "./runningWidget";
import { type WidgetAppEntry } from "./widgetApps";

const ROOM_ID = "!room:example.org";

function entry(id: string, bundled = false): WidgetAppEntry {
    return {
        id,
        content: { type: "m.custom", url: "https://app.example.org/widget?room=$matrix_room_id", name: "App" },
        ...(bundled ? { bundled: true } : {}),
    };
}

describe("an app's remembered answers", () => {
    let client: MatrixClient;
    const store = (): SDKContextClass["widgetPermissionStore"] => SDKContextClass.instance.widgetPermissionStore;
    const widget = (app: WidgetAppEntry, roomId: string | null): ElementWidget =>
        new ElementWidget(widgetToRun(app, roomId, client.getSafeUserId()));

    beforeEach(() => {
        localStorage.clear();
        client = stubClient();
    });

    it("has nothing when nothing was remembered", () => {
        expect(rememberedForApp(client, entry("app"))).toEqual([]);
    });

    it("finds capabilities remembered with no room and in a room, and forgets one place's", () => {
        const app = entry("app");
        localStorage.setItem(
            `haven_app_caps|haven_app|https://app.example.org`,
            JSON.stringify(["org.matrix.msc2762.receive.state_event:m.room.topic"]),
        );
        localStorage.setItem(
            `haven_app_caps|haven_app_${ROOM_ID}|https://app.example.org`,
            JSON.stringify(["m.always_on_screen"]),
        );

        const found = rememberedForApp(client, app);
        expect(found.map((p) => [p.roomId, p.kind, p.capabilities])).toEqual([
            [null, WidgetKind.Account, ["org.matrix.msc2762.receive.state_event:m.room.topic"]],
            [ROOM_ID, WidgetKind.Room, ["m.always_on_screen"]],
        ]);

        forgetForApp(client, app, ROOM_ID, "capabilities");
        expect(rememberedForApp(client, app).map((p) => p.roomId)).toEqual([null]);
    });

    it("doesn't take another app's whose id starts the same", () => {
        localStorage.setItem(`haven_app_caps|haven_app2|https://app.example.org`, JSON.stringify(["m.always_on_screen"]));
        expect(rememberedForApp(client, entry("app"))).toEqual([]);
    });

    it("finds and forgets loading without asking and confirming identity, in the room they were given in", () => {
        const app = entry("app");
        store().grantLoadPermission(widget(app, ROOM_ID), WidgetKind.Room, ROOM_ID);
        store().setOIDCState(widget(app, ROOM_ID), WidgetKind.Room, ROOM_ID, OIDCState.Denied);
        store().setOIDCState(widget(app, null), WidgetKind.Account, undefined, OIDCState.Allowed);

        const found = rememberedForApp(client, app);
        expect(found.map((p) => [p.roomId, p.loadsWithoutAsking, p.identity])).toEqual([
            [null, false, "allowed"],
            [ROOM_ID, true, "refused"],
        ]);

        forgetForApp(client, app, ROOM_ID, "load");
        forgetForApp(client, app, ROOM_ID, "identity");
        forgetForApp(client, app, null, "identity");
        expect(rememberedForApp(client, app)).toEqual([]);
        expect(store().isLoadPermissionRemembered(widget(app, ROOM_ID), WidgetKind.Room, ROOM_ID)).toBe(false);
    });

    it("leaves out loading for a bundled app, which never asks", () => {
        const app = entry("bundled", true);
        store().grantLoadPermission(widget(app, null), WidgetKind.Account, undefined);
        expect(rememberedForApp(client, app)).toEqual([]);
    });
});
