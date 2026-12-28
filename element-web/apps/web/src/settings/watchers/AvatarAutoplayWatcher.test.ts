/*
Copyright 2026 New Vector Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { describe, it, expect, vi, afterEach } from "vitest";
import { setAvatarAutoplay } from "@element-hq/web-shared-components";

import SettingsStore from "../SettingsStore";
import { AvatarAutoplayWatcher } from "./AvatarAutoplayWatcher";

vi.mock("@element-hq/web-shared-components", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    setAvatarAutoplay: vi.fn(),
}));

describe("AvatarAutoplayWatcher", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("passes both settings on at start, again when either changes, and stops watching", () => {
        const values: Record<string, boolean> = {
            "Haven.autoplayUserAvatars": true,
            "Haven.autoplayRoomAvatars": true,
        };
        vi.spyOn(SettingsStore, "getValue").mockImplementation(((name: string) => values[name]) as any);
        const callbacks: Array<() => void> = [];
        vi.spyOn(SettingsStore, "watchSetting").mockImplementation((name, _roomId, cb) => {
            callbacks.push(cb as unknown as () => void);
            return `ref-${name}`;
        });
        const unwatch = vi.spyOn(SettingsStore, "unwatchSetting").mockImplementation(() => {});

        const watcher = new AvatarAutoplayWatcher();
        watcher.start();
        expect(setAvatarAutoplay).toHaveBeenLastCalledWith({ user: true, room: true });

        values["Haven.autoplayRoomAvatars"] = false;
        callbacks[1]();
        expect(setAvatarAutoplay).toHaveBeenLastCalledWith({ user: true, room: false });

        watcher.stop();
        expect(unwatch).toHaveBeenCalledWith("ref-Haven.autoplayUserAvatars");
        expect(unwatch).toHaveBeenCalledWith("ref-Haven.autoplayRoomAvatars");
    });
});
