// @vitest-environment happy-dom
// Haven: widgets and games the host bundles, from config.json.
import { describe, it, expect, vi, beforeEach } from "vitest";

const { config } = vi.hoisted(() => ({
    config: { list: [] as unknown[], off: "", bridgeWidgetsUrl: undefined as string | undefined },
}));
vi.mock("./config", () => ({
    getBundledAppsConfig: () => config.list,
    getBridgeWidgetsUrl: () => config.bridgeWidgetsUrl,
    isAppEnabled: (id: string) => id !== config.off,
}));
vi.mock("../../../element-web/apps/web/src/customisations/Media", () => ({
    mediaFromMxc: (mxc: string) => ({ getSquareThumbnailHttp: () => `https://media.example/${mxc.slice(6)}` }),
}));

import { getBundledGames, getBundledWidgets } from "./bundledApps";
import { isSameWidget } from "./widgetApps/widgetApps";
import { widgetIdentity } from "./widgetApps/widgetTemplate";

describe("bundled apps", () => {
    beforeEach(() => {
        config.off = "";
        config.list = [];
        config.bridgeWidgetsUrl = undefined;
        delete (window as { electron?: unknown }).electron;
    });

    it("takes games from the build, the web or an mxc", () => {
        config.list = [
            { id: "a", type: "game", name: "A", url: "games/a%20b.xdc", icon: "games/a.png" },
            { id: "b", type: "game", name: "B", url: "https://example.org/b.swf?v=2" },
            { id: "c", type: "game", name: "C", url: "mxc://example.org/c", flash: true, icon: "mxc://example.org/i" },
        ];
        const [a, b, c] = getBundledGames();
        expect(a).toMatchObject({ id: "bundled:a", source: { kind: "web" }, fileName: "a b.xdc", bundled: true });
        expect((a.source as { url: string }).url).toBe(new URL("games/a%20b.xdc", window.location.href).toString());
        expect(a.flash).toBeUndefined();
        expect(b.flash).toBe(true);
        expect(c).toMatchObject({ source: { kind: "mxc", url: "mxc://example.org/c" }, flash: true });
        expect(c.icon).toBe("https://media.example/example.org/i");
        expect([a, b, c].every((game) => game.defaultMoves.kind === "account")).toBe(true);
    });

    it("takes widgets without a room or widget id of their own", () => {
        config.list = [
            { id: "w", type: "widget", name: "W", url: "https://w.example/?room=$matrix_room_id&widgetId=x" },
        ];
        const [widget] = getBundledWidgets();
        expect(widget.content).toEqual({ type: "m.custom", url: "https://w.example/?room=$matrix_room_id", name: "W" });
        expect(widget.defaultRoomId).toBeUndefined();
    });

    it("ignores what's incomplete, repeated or not something to load", () => {
        config.list = [
            null,
            { id: "a", type: "game", name: "A" },
            { id: "b", type: "game", name: "B", url: "javascript:alert(1)" },
            { id: "c", type: "widget", name: "C", url: "javascript:alert(1)" },
            { id: "d", type: "thing", name: "D", url: "https://d.example" },
            { id: "e", type: "game", name: "E", url: "games/e.xdc" },
            { id: "e", type: "game", name: "E again", url: "games/e2.xdc" },
        ];
        expect(getBundledGames().map((game) => game.name)).toEqual(["E"]);
        expect(getBundledWidgets()).toEqual([]);
    });

    describe("bridge widgets", () => {
        const hosted = "https://pds.example/widget?matrix_user_id=$matrix_user_id&theme=$theme";
        const entry = { id: "bluesky", type: "widget", name: "Bluesky", url: hosted, bundle: "bluesky" };

        it("open Haven's own copy in the desktop app, on an origin of its own", () => {
            (window as { electron?: unknown }).electron = {};
            config.list = [entry];
            const [widget] = getBundledWidgets();
            expect(widget.content.url).toBe("haven-widget://bluesky/index.html?user=$matrix_user_id&theme=$theme");
            expect(widget).toMatchObject({ bridgeWidget: "bluesky", hostedUrl: hosted });
            // Its code loads after the page, so it's asked what it may do once it says it's ready.
            expect(widget.content.waitForIframeLoad).toBe(false);
        });

        it("open the copy at haven.bridge_widgets_url on the web", () => {
            config.bridgeWidgetsUrl = "https://{name}.widgets.example/bridge-widgets/{name}";
            config.list = [entry];
            expect(getBundledWidgets()[0].content.url).toBe(
                "https://bluesky.widgets.example/bridge-widgets/bluesky/index.html?user=$matrix_user_id&theme=$theme",
            );
        });

        it("open the bridge's own page without a copy on another origin", () => {
            config.list = [entry];
            expect(getBundledWidgets()[0].content.url).toBe(hosted);
            expect(getBundledWidgets()[0].bridgeWidget).toBeUndefined();
            expect(getBundledWidgets()[0].content.waitForIframeLoad).toBeUndefined();

            config.bridgeWidgetsUrl = "/bridge-widgets/{name}/";
            config.list = [{ ...entry }];
            expect(getBundledWidgets()[0].content.url).toBe(hosted);
        });

        it("ignore a bundle that isn't a widget name", () => {
            (window as { electron?: unknown }).electron = {};
            config.list = [{ ...entry, bundle: "../bluesky" }];
            expect(getBundledWidgets()[0].content.url).toBe(hosted);
        });

        it("are the same widget as a room's copy of the bridge's page", () => {
            (window as { electron?: unknown }).electron = {};
            config.list = [entry];
            const [widget] = getBundledWidgets();
            const roomCopy =
                "https://pds.example/widget?theme=$theme&matrix_user_id=$matrix_user_id&matrix_room_id=$matrix_room_id";
            expect(isSameWidget(widget, widgetIdentity(roomCopy))).toBe(true);
            expect(isSameWidget(widget, widgetIdentity("https://other.example/widget"))).toBe(false);
        });
    });

    it("has none of a kind the host turned off", () => {
        config.list = [{ id: "e", type: "game", name: "E", url: "games/e.xdc" }];
        config.off = "games";
        expect(getBundledGames()).toEqual([]);
    });
});
