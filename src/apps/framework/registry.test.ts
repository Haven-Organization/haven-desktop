// @vitest-environment happy-dom
// Haven: a widget the user added that the host also bundles shows once, except in Settings > Apps.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MatrixEvent, type MatrixClient } from "matrix-js-sdk/src/matrix";

const { config, hidden, client } = vi.hoisted(() => ({
    config: { list: [] as unknown[] },
    hidden: new Set<string>(),
    client: { accountData: new Map<string, unknown>() },
}));
vi.mock("./config", () => ({
    getBundledAppsConfig: () => config.list,
    isAppEnabled: () => true,
}));
vi.mock("./appPreferences", () => ({ isAppShownByUser: (_c: unknown, id: string) => !hidden.has(id) }));
vi.mock("../social/app", () => ({ socialApp: { id: "social", name: "Social" } }));
vi.mock("./gameApps/gameAppRegistry", () => ({ getGameApps: () => [] }));
vi.mock("../../../element-web/apps/web/src/customisations/Media", () => ({
    mediaFromMxc: () => ({ getSquareThumbnailHttp: () => undefined }),
}));
vi.mock("../../../element-web/apps/web/src/MatrixClientPeg", () => ({
    MatrixClientPeg: {
        get: () =>
            ({
                getAccountData: (type: string) =>
                    client.accountData.has(type)
                        ? new MatrixEvent({ type, content: client.accountData.get(type) as object })
                        : undefined,
            }) as unknown as MatrixClient,
    },
}));

import { getAllApps, getApp, getLaunchableApps, getMergedAppIds, idsShownAs, shownPinnedIds } from "./registry";
import { resetBundledApps } from "./bundledApps";
import { WIDGET_APPS_EVENT_TYPE } from "./widgetApps/widgetApps";

const BUNDLED_URL = "https://bridge.example/widget?matrix_user_id=$matrix_user_id&theme=$theme";
const ADDED_URL =
    "https://bridge.example/widget?matrix_user_id=$matrix_user_id&matrix_room_id=$matrix_room_id&theme=$theme";

const ids = (apps: { id: string }[]): string[] => apps.map((app) => app.id);

describe("apps merged into the bundled one", () => {
    beforeEach(() => {
        resetBundledApps();
        hidden.clear();
        config.list = [{ id: "bridge", type: "widget", name: "Bridge", url: BUNDLED_URL }];
        client.accountData.set(WIDGET_APPS_EVENT_TYPE, {
            widgets: [
                { id: "widget:added", content: { type: "m.custom", url: ADDED_URL, name: "Bridge" } },
                { id: "widget:other", content: { type: "m.custom", url: "https://other.example/", name: "Other" } },
            ],
        });
    });

    it("shows a widget the user added that the host bundles as the bundled one", () => {
        expect(getMergedAppIds()).toEqual(new Map([["widget:added", "bundled:bridge"]]));
        expect(ids(getLaunchableApps())).toEqual(["social", "bundled:bridge", "widget:other"]);
        expect(idsShownAs("bundled:bridge")).toEqual(["bundled:bridge", "widget:added"]);
    });

    it("still lists both in Settings, and still opens the merged one", () => {
        expect(ids(getAllApps())).toEqual(["social", "bundled:bridge", "widget:added", "widget:other"]);
        expect(getApp("widget:added")?.id).toBe("widget:added");
    });

    it("pins the bundled one when the merged one is pinned", () => {
        expect(shownPinnedIds(["widget:added", "social"])).toEqual(["bundled:bridge", "social"]);
        expect(shownPinnedIds(["bundled:bridge", "widget:added"])).toEqual(["bundled:bridge"]);
    });

    it("shows the user's own when the bundled one is turned off", () => {
        hidden.add("bundled:bridge");
        expect(getMergedAppIds().size).toBe(0);
        expect(ids(getLaunchableApps())).toEqual(["social", "widget:added", "widget:other"]);
        expect(shownPinnedIds(["widget:added"])).toEqual(["widget:added"]);
    });

    it("shows a widget the user added on purpose beside the bundled one, named as the widget", () => {
        client.accountData.set(WIDGET_APPS_EVENT_TYPE, {
            widgets: [
                {
                    id: "widget:added",
                    content: { type: "m.custom", url: ADDED_URL, name: "Bridge" },
                    keep_separate: true,
                },
            ],
        });
        expect(getMergedAppIds().size).toBe(0);
        expect(ids(getLaunchableApps())).toEqual(["social", "bundled:bridge", "widget:added"]);
        expect(getApp("widget:added")?.name).toBe("Bridge (Widget)");
        expect(getApp("bundled:bridge")?.name).toBe("Bridge");
    });

    it("doesn't call it the widget when it's the only one shown", () => {
        hidden.add("bundled:bridge");
        expect(getApp("widget:added")?.name).toBe("Bridge");
        expect(getApp("widget:other")?.name).toBe("Other");
        config.list = [];
        resetBundledApps();
        hidden.clear();
        expect(getApp("widget:added")?.name).toBe("Bridge");
    });
});
