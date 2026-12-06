/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import PlatformPeg from "../PlatformPeg";
import type BasePlatform from "../BasePlatform";
import {
    HIDE_DEVICE_INFO_SETTING,
    clearServerDeviceName,
    deviceDisplayNameForLogin,
    isDeviceInfoHidden,
    isHideDeviceInfoForNextLogin,
    markDeviceInfoHidden,
    setHideDeviceInfoForNextLogin,
    syncPlatformForUser,
    takeHideDeviceInfoForNextLogin,
} from "./hideDeviceInfo";

describe("hideDeviceInfo", () => {
    let platform: { supportsSetting: ReturnType<typeof vi.fn>; setSettingValue: ReturnType<typeof vi.fn> };

    beforeEach(() => {
        localStorage.clear();
        platform = {
            supportsSetting: vi.fn((name?: string) => name === HIDE_DEVICE_INFO_SETTING),
            setSettingValue: vi.fn().mockResolvedValue(undefined),
        };
        PlatformPeg.set(platform as unknown as BasePlatform);
    });

    afterEach(() => {
        localStorage.clear();
    });

    it("sends the default device name unless the option is on for the next login", () => {
        expect(deviceDisplayNameForLogin("Haven Desktop: Linux")).toBe("Haven Desktop: Linux");

        setHideDeviceInfoForNextLogin(true);
        expect(deviceDisplayNameForLogin("Haven Desktop: Linux")).toBeUndefined();
    });

    it("applies to the next login only", () => {
        setHideDeviceInfoForNextLogin(true);

        expect(takeHideDeviceInfoForNextLogin()).toBe(true);
        expect(isHideDeviceInfoForNextLogin()).toBe(false);
        expect(takeHideDeviceInfoForNextLogin()).toBe(false);
    });

    it("tells the desktop app as soon as the option changes, to cover the login's own requests", () => {
        setHideDeviceInfoForNextLogin(true);
        expect(platform.setSettingValue).toHaveBeenLastCalledWith(HIDE_DEVICE_INFO_SETTING, true);

        setHideDeviceInfoForNextLogin(false);
        expect(platform.setSettingValue).toHaveBeenLastCalledWith(HIDE_DEVICE_INFO_SETTING, false);
    });

    it("leaves the platform alone where it can't hide the User-Agent (the web)", () => {
        platform.supportsSetting.mockReturnValue(false);

        setHideDeviceInfoForNextLogin(true);

        expect(platform.setSettingValue).not.toHaveBeenCalled();
    });

    it("remembers which accounts logged in with it", async () => {
        markDeviceInfoHidden("@alice:example.org");

        expect(isDeviceInfoHidden("@alice:example.org")).toBe(true);
        expect(isDeviceInfoHidden("@bob:example.org")).toBe(false);

        await syncPlatformForUser("@alice:example.org");
        expect(platform.setSettingValue).toHaveBeenLastCalledWith(HIDE_DEVICE_INFO_SETTING, true);
        await syncPlatformForUser("@bob:example.org");
        expect(platform.setSettingValue).toHaveBeenLastCalledWith(HIDE_DEVICE_INFO_SETTING, false);
    });

    it("ignores a damaged list of accounts", () => {
        localStorage.setItem("haven_hide_device_info_users", "{not json");
        expect(isDeviceInfoHidden("@alice:example.org")).toBe(false);

        markDeviceInfoHidden("@alice:example.org");
        expect(isDeviceInfoHidden("@alice:example.org")).toBe(true);
    });

    describe("clearServerDeviceName", () => {
        const makeClient = (displayName?: string): MatrixClient =>
            ({
                getDeviceId: () => "DEVICE",
                getDevice: vi.fn().mockResolvedValue({ device_id: "DEVICE", display_name: displayName }),
                setDeviceDetails: vi.fn().mockResolvedValue({}),
            }) as unknown as MatrixClient;

        it("clears a name the server gave the device", async () => {
            const client = makeClient("Haven (Linux)");
            await clearServerDeviceName(client);
            expect(client.setDeviceDetails).toHaveBeenCalledWith("DEVICE", { display_name: "" });
        });

        it("does nothing for a device without a name", async () => {
            const client = makeClient(undefined);
            await clearServerDeviceName(client);
            expect(client.setDeviceDetails).not.toHaveBeenCalled();
        });

        it("doesn't throw if the server won't change it", async () => {
            const client = makeClient("Haven (Linux)");
            vi.mocked(client.setDeviceDetails).mockRejectedValue(new Error("nope"));
            await expect(clearServerDeviceName(client)).resolves.toBeUndefined();
        });
    });
});
