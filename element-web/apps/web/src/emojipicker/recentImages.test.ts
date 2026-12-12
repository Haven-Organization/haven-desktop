/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { afterEach, describe, expect, it, vi } from "vitest";

import SettingsStore from "../settings/SettingsStore";
import { SettingLevel } from "../settings/SettingLevel";
import { add, get, type RecentPackImages } from "./recentImages";

describe("recentImages", () => {
    let stored: RecentPackImages | undefined;

    function mockStore(initial?: RecentPackImages): void {
        stored = initial;
        vi.spyOn(SettingsStore, "getValue").mockImplementation((() => stored) as never);
        vi.spyOn(SettingsStore, "setValue").mockImplementation(async (name, _room, level, value) => {
            expect(name).toBe("Haven.recentPackImages");
            expect(level).toBe(SettingLevel.ACCOUNT);
            stored = value as RecentPackImages;
        });
    }

    afterEach(() => vi.restoreAllMocks());

    it("counts each image, keeping emoji and stickers apart", () => {
        mockStore();
        add("emoticon", "mxc://a");
        add("emoticon", "mxc://b");
        add("emoticon", "mxc://a");
        add("sticker", "mxc://s");

        expect(get("emoticon")).toEqual([
            { mxc: "mxc://a", total: 2 },
            { mxc: "mxc://b", total: 1 },
        ]);
        expect(get("sticker")).toEqual([{ mxc: "mxc://s", total: 1 }]);
    });

    it("puts the more recently used first among equal counts", () => {
        mockStore({ emoticon: [], sticker: [] });
        add("emoticon", "mxc://a");
        add("emoticon", "mxc://b");
        expect(get("emoticon").map((entry) => entry.mxc)).toEqual(["mxc://b", "mxc://a"]);
    });

    it("keeps at most 100 per kind", () => {
        mockStore({
            emoticon: Array.from({ length: 100 }, (_, i) => ({ mxc: `mxc://old${i}`, total: 1 })),
            sticker: [],
        });
        add("emoticon", "mxc://new");
        expect(stored!.emoticon).toHaveLength(100);
        expect(stored!.emoticon[0].mxc).toBe("mxc://new");
    });
});
