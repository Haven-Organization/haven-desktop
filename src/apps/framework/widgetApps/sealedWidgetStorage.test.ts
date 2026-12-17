// @vitest-environment happy-dom
// Haven: what the sealed bridge widgets keep - by account and widget, within limits, until sign-out.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";

import {
    clearSealedWidgetStorage,
    MAX_AREA_ENTRIES,
    MAX_VALUE_LENGTH,
    MAX_WIDGET_LENGTH,
    SealedWidgetStorage,
} from "./sealedWidgetStorage";

const ALICE = "@alice:example.org";
const BOB = "@bob:example.org";

describe("SealedWidgetStorage", () => {
    beforeEach(async () => {
        await clearSealedWidgetStorage(ALICE);
        await clearSealedWidgetStorage(BOB);
    });

    it("keeps each account's and widget's values apart", async () => {
        await new SealedWidgetStorage(ALICE, "nostr").store("local", "a", "1");
        await new SealedWidgetStorage(ALICE, "nostr").store("session", "s", "2");
        await new SealedWidgetStorage(ALICE, "nostr").store("keys", "k", { pair: { id: "x", n: 3 } });

        expect(await new SealedWidgetStorage(ALICE, "nostr").load()).toEqual({
            local: { a: "1" },
            session: { s: "2" },
            keys: { k: { pair: { id: "x", n: 3 } } },
        });
        const none = { local: {}, session: {}, keys: {} };
        expect(await new SealedWidgetStorage(ALICE, "bluesky").load()).toEqual(none);
        expect(await new SealedWidgetStorage(BOB, "nostr").load()).toEqual(none);
    });

    it("loads what was stored just before, and deletes", async () => {
        const storage = new SealedWidgetStorage(ALICE, "nostr");
        void storage.store("local", "a", "1");
        void storage.store("local", "b", "2");
        void storage.store("local", "a", null);
        expect((await storage.load()).local).toEqual({ b: "2" });
    });

    it("refuses what isn't a value, a name or an area", async () => {
        const storage = new SealedWidgetStorage(ALICE, "nostr");
        await expect(storage.store("cookies", "a", "1")).rejects.toThrow();
        await expect(storage.store("local", 1, "1")).rejects.toThrow();
        await expect(storage.store("local", "a", { b: "1" })).rejects.toThrow();
        await expect(storage.store("local", "a", undefined)).rejects.toThrow();
        await expect(storage.store("keys", "a", [1])).rejects.toThrow();
        await expect(storage.store("keys", "a", { a: { b: { c: { d: "1" } } } })).rejects.toThrow();
    });

    it("limits a value, how many there are, and the widget's total", async () => {
        const storage = new SealedWidgetStorage(ALICE, "nostr");
        await expect(storage.store("local", "a", "x".repeat(MAX_VALUE_LENGTH + 1))).rejects.toThrow("Too large");

        const most = "x".repeat(MAX_VALUE_LENGTH);
        for (let i = 0; i < MAX_WIDGET_LENGTH / MAX_VALUE_LENGTH; i++) await storage.store("local", `${i}`, most);
        await expect(storage.store("local", "more", "x")).rejects.toThrow("Too much");
        // Replacing one isn't adding to it.
        await storage.store("local", "0", most);

        const other = new SealedWidgetStorage(ALICE, "bluesky");
        for (let i = 0; i < MAX_AREA_ENTRIES; i++) await other.store("session", `${i}`, "x");
        await expect(other.store("session", "more", "x")).rejects.toThrow("Too many");
        await other.store("session", "0", "y");
    });

    it("forgets an account's values at sign-out, and takes none from a widget left running", async () => {
        const storage = new SealedWidgetStorage(ALICE, "nostr");
        const bobs = new SealedWidgetStorage(BOB, "nostr");
        await storage.store("local", "a", "1");
        await storage.store("session", "a", "1");
        await bobs.store("local", "a", "1");

        const late = storage.store("local", "late", "1");
        const refused = expect(late).rejects.toThrow();
        await clearSealedWidgetStorage(ALICE);
        await refused;
        await expect(storage.store("local", "b", "1")).rejects.toThrow("Signed out");
        await expect(storage.store("session", "b", "1")).rejects.toThrow("Signed out");

        expect(await new SealedWidgetStorage(ALICE, "nostr").load()).toEqual({ local: {}, session: {}, keys: {} });
        expect((await bobs.load()).local).toEqual({ a: "1" });
    });
});
