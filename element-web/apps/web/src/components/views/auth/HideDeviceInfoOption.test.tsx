/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "test-utils-rtl";

import HideDeviceInfoOption from "./HideDeviceInfoOption";
import PlatformPeg from "../../../PlatformPeg";
import type BasePlatform from "../../../BasePlatform";
import { isHideDeviceInfoForNextLogin, setHideDeviceInfoForNextLogin } from "../../../utils/hideDeviceInfo";

describe("<HideDeviceInfoOption />", () => {
    const setPlatform = (desktop: boolean): void => {
        PlatformPeg.set({
            supportsSetting: vi.fn(() => desktop),
            setSettingValue: vi.fn().mockResolvedValue(undefined),
        } as unknown as BasePlatform);
    };

    beforeEach(() => {
        localStorage.clear();
        setPlatform(false);
    });

    it("keeps the option behind Advanced", () => {
        render(<HideDeviceInfoOption />);

        expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
        expect(screen.getByRole("checkbox", { name: /Hide device info from server/ })).not.toBeChecked();
    });

    it("turns the option on for the next login", () => {
        render(<HideDeviceInfoOption />);
        fireEvent.click(screen.getByRole("button", { name: "Advanced" }));

        fireEvent.click(screen.getByRole("checkbox", { name: /Hide device info from server/ }));

        expect(isHideDeviceInfoForNextLogin()).toBe(true);
    });

    it("shows the option already open when it's on, e.g. after an SSO round trip", () => {
        setHideDeviceInfoForNextLogin(true);
        render(<HideDeviceInfoOption />);

        expect(screen.getByRole("checkbox", { name: /Hide device info from server/ })).toBeChecked();
    });

    it("mentions the app and system only where it can hide them (desktop)", () => {
        setHideDeviceInfoForNextLogin(true);
        render(<HideDeviceInfoOption />);
        expect(screen.queryByText(/which app and system/)).not.toBeInTheDocument();

        setPlatform(true);
        render(<HideDeviceInfoOption />);
        expect(screen.getByText(/which app and system/)).toBeInTheDocument();
    });

    it("says the browser still shows itself when signing in on a browser page (MAS, SSO)", () => {
        setHideDeviceInfoForNextLogin(true);
        setPlatform(true);
        render(<HideDeviceInfoOption signInInBrowser />);

        expect(screen.getByText(/Your browser still identifies itself on the sign-in page/)).toBeInTheDocument();
    });
});
