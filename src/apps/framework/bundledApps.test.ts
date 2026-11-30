// @vitest-environment happy-dom
// Haven: widgets and games the host bundles, from config.json.
import { describe, it, expect, vi, beforeEach } from "vitest";

const { config } = vi.hoisted(() => ({ config: { list: [] as unknown[], off: "" } }));
vi.mock("./config", () => ({
    getBundledAppsConfig: () => config.list,
    isAppEnabled: (id: string) => id !== config.off,
}));
vi.mock("../../../element-web/apps/web/src/customisations/Media", () => ({
    mediaFromMxc: (mxc: string) => ({ getSquareThumbnailHttp: () => `https://media.example/${mxc.slice(6)}` }),
}));

import { getBundledGames, getBundledWidgets } from "./bundledApps";

describe("bundled apps", () => {
    beforeEach(() => {
        config.off = "";
        config.list = [];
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

    it("has none of a kind the host turned off", () => {
        config.list = [{ id: "e", type: "game", name: "E", url: "games/e.xdc" }];
        config.off = "games";
        expect(getBundledGames()).toEqual([]);
    });
});
