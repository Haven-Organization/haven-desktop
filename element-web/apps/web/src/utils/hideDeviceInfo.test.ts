/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import PlatformPeg from "../PlatformPeg";
import type BasePlatform from "../BasePlatform";
import {
    HIDE_DEVICE_INFO_SETTING,
    deviceDisplayNameForLogin,
    isDeviceInfoHidden,
    isHideDeviceInfoForNextLogin,
    markDeviceInfoHidden,
    setHideDeviceInfoForNextLogin,
    syncPlatformForUser,
    takeHideDeviceInfoForNextLogin,
} from "./hideDeviceInfo";
import { setDeviceNameForNextLogin } from "./nextLoginOptions";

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

    it("sends a device name chosen for the next login, even when hiding device info", () => {
        setDeviceNameForNextLogin("Work laptop");
        expect(deviceDisplayNameForLogin("Haven Desktop: Linux")).toBe("Work laptop");

        setHideDeviceInfoForNextLogin(true);
        expect(deviceDisplayNameForLogin("Haven Desktop: Linux")).toBe("Work laptop");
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
});
