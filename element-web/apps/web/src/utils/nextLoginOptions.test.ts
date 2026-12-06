/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import SettingsStore from "../settings/SettingsStore";
import { SettingLevel } from "../settings/SettingLevel";
import { SlidingSyncManager } from "../SlidingSyncManager";
import {
    enableSlidingSyncForLogin,
    getDeviceNameForNextLogin,
    homeserverSupportsSlidingSync,
    isSlidingSyncForNextLogin,
    setDeviceNameForNextLogin,
    setServerDeviceName,
    setSlidingSyncForNextLogin,
    takeNextLoginOptions,
} from "./nextLoginOptions";

describe("nextLoginOptions", () => {
    beforeEach(() => {
        localStorage.clear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("keeps the options for the next login only", () => {
        setDeviceNameForNextLogin("  Work laptop ");
        setSlidingSyncForNextLogin(true);

        expect(takeNextLoginOptions()).toEqual({ deviceName: "Work laptop", slidingSync: true });
        expect(getDeviceNameForNextLogin()).toBe("");
        expect(isSlidingSyncForNextLogin()).toBe(false);
        expect(takeNextLoginOptions()).toEqual({ deviceName: "", slidingSync: false });
    });

    it("treats a blank device name as none", () => {
        setDeviceNameForNextLogin("   ");
        expect(getDeviceNameForNextLogin()).toBe("");
    });

    describe("homeserverSupportsSlidingSync", () => {
        const respond = (body: unknown, status = 200): void => {
            vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));
        };

        it("reads the server's unstable features", async () => {
            respond({ unstable_features: { "org.matrix.simplified_msc3575": true } });
            await expect(homeserverSupportsSlidingSync("https://hs.example.org/")).resolves.toBe(true);
            expect(fetch).toHaveBeenCalledWith("https://hs.example.org/_matrix/client/versions", expect.anything());

            respond({ unstable_features: {} });
            await expect(homeserverSupportsSlidingSync("https://hs.example.org")).resolves.toBe(false);
        });

        it("says no when the server can't be reached", async () => {
            respond({}, 500);
            await expect(homeserverSupportsSlidingSync("https://hs.example.org")).resolves.toBe(false);

            vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
            await expect(homeserverSupportsSlidingSync("https://hs.example.org")).resolves.toBe(false);
        });
    });

    describe("enableSlidingSyncForLogin", () => {
        const client = {} as MatrixClient;

        it("turns on sliding sync for the session where the server supports it", async () => {
            vi.spyOn(SlidingSyncManager.instance, "nativeSlidingSyncSupport").mockResolvedValue(true);
            const setValue = vi.spyOn(SettingsStore, "setValue").mockResolvedValue(undefined);

            await enableSlidingSyncForLogin(client);

            expect(setValue).toHaveBeenCalledWith("feature_simplified_sliding_sync", null, SettingLevel.DEVICE, true);
        });

        it("leaves it off where the server doesn't", async () => {
            vi.spyOn(SlidingSyncManager.instance, "nativeSlidingSyncSupport").mockResolvedValue(false);
            const setValue = vi.spyOn(SettingsStore, "setValue").mockResolvedValue(undefined);

            await enableSlidingSyncForLogin(client);

            expect(setValue).not.toHaveBeenCalled();
        });
    });

    describe("setServerDeviceName", () => {
        const makeClient = (displayName?: string): MatrixClient =>
            ({
                getDeviceId: () => "DEVICE",
                getDevice: vi.fn().mockResolvedValue({ device_id: "DEVICE", display_name: displayName }),
                setDeviceDetails: vi.fn().mockResolvedValue({}),
            }) as unknown as MatrixClient;

        it("renames a device the server named otherwise", async () => {
            const client = makeClient("Haven (Linux)");
            await setServerDeviceName(client, "Work laptop");
            expect(client.setDeviceDetails).toHaveBeenCalledWith("DEVICE", { display_name: "Work laptop" });
        });

        it("clears a name the server gave the device", async () => {
            const client = makeClient("Haven (Linux)");
            await setServerDeviceName(client, "");
            expect(client.setDeviceDetails).toHaveBeenCalledWith("DEVICE", { display_name: "" });
        });

        it("does nothing when the name is already right", async () => {
            const client = makeClient(undefined);
            await setServerDeviceName(client, "");
            expect(client.setDeviceDetails).not.toHaveBeenCalled();
        });

        it("doesn't throw if the server won't change it", async () => {
            const client = makeClient("Haven (Linux)");
            vi.mocked(client.setDeviceDetails).mockRejectedValue(new Error("nope"));
            await expect(setServerDeviceName(client, "")).resolves.toBeUndefined();
        });
    });
});
