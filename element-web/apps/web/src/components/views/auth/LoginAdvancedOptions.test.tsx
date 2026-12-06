/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import React from "react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "test-utils-rtl";

import LoginAdvancedOptions from "./LoginAdvancedOptions";
import PlatformPeg from "../../../PlatformPeg";
import type BasePlatform from "../../../BasePlatform";
import { isHideDeviceInfoForNextLogin, setHideDeviceInfoForNextLogin } from "../../../utils/hideDeviceInfo";
import {
    getDeviceNameForNextLogin,
    isSlidingSyncForNextLogin,
    setSlidingSyncForNextLogin,
} from "../../../utils/nextLoginOptions";

const HS_URL = "https://matrix.example.org";

describe("<LoginAdvancedOptions />", () => {
    const setPlatform = (desktop: boolean): void => {
        PlatformPeg.set({
            supportsSetting: vi.fn(() => desktop),
            setSettingValue: vi.fn().mockResolvedValue(undefined),
        } as unknown as BasePlatform);
    };
    const mockVersions = (slidingSync: boolean): void => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response(
                JSON.stringify({
                    versions: ["v1.11"],
                    unstable_features: { "org.matrix.simplified_msc3575": slidingSync },
                }),
            ),
        );
    };
    const openAdvanced = (): void => {
        fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    };

    beforeEach(() => {
        localStorage.clear();
        setPlatform(true);
        mockVersions(true);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("keeps the options behind Advanced, next to a leading link", () => {
        render(<LoginAdvancedOptions homeserverUrl={HS_URL} leading={<a href="#">Forgot password?</a>} />);

        expect(screen.getByText("Forgot password?")).toBeInTheDocument();
        expect(screen.queryByRole("switch")).not.toBeInTheDocument();
        openAdvanced();
        expect(screen.getByRole("switch", { name: "Hide device info from server" })).toHaveAttribute(
            "aria-checked",
            "false",
        );
    });

    it("turns hiding device info on for the next login", () => {
        render(<LoginAdvancedOptions homeserverUrl={HS_URL} />);
        openAdvanced();

        fireEvent.click(screen.getByRole("switch", { name: "Hide device info from server" }));

        expect(isHideDeviceInfoForNextLogin()).toBe(true);
    });

    it("shows the options already open when one is set, e.g. after an SSO round trip", () => {
        setHideDeviceInfoForNextLogin(true);
        render(<LoginAdvancedOptions homeserverUrl={HS_URL} />);

        expect(screen.getByRole("switch", { name: "Hide device info from server" })).toHaveAttribute(
            "aria-checked",
            "true",
        );
    });

    it("offers hiding device info only in the desktop app, but a device name everywhere", () => {
        setPlatform(false);
        render(<LoginAdvancedOptions homeserverUrl={HS_URL} />);
        openAdvanced();

        expect(screen.queryByRole("switch", { name: "Hide device info from server" })).not.toBeInTheDocument();
        expect(screen.getByLabelText("Device name")).toBeInTheDocument();
    });

    it("sets the device name for the next login", () => {
        render(<LoginAdvancedOptions homeserverUrl={HS_URL} />);
        openAdvanced();

        fireEvent.change(screen.getByLabelText("Device name"), { target: { value: "Work laptop" } });

        expect(getDeviceNameForNextLogin()).toBe("Work laptop");
    });

    it("offers sliding sync where the server supports it, off by default", async () => {
        render(<LoginAdvancedOptions homeserverUrl={HS_URL} />);
        openAdvanced();

        const toggle = await screen.findByRole("switch", { name: "Use sliding sync" });
        expect(toggle).toHaveAttribute("aria-checked", "false");
        fireEvent.click(toggle);
        expect(isSlidingSyncForNextLogin()).toBe(true);
        expect(fetch).toHaveBeenCalledWith(`${HS_URL}/_matrix/client/versions`, expect.anything());
    });

    it("doesn't offer sliding sync where the server lacks it, and drops a choice made for another", async () => {
        mockVersions(false);
        setSlidingSyncForNextLogin(true);
        render(<LoginAdvancedOptions homeserverUrl={HS_URL} />);

        await waitFor(() => expect(isSlidingSyncForNextLogin()).toBe(false));
        expect(screen.queryByRole("switch", { name: "Use sliding sync" })).not.toBeInTheDocument();
    });

    it("says the browser still shows itself when signing in on a browser page (MAS, SSO)", () => {
        setHideDeviceInfoForNextLogin(true);
        render(<LoginAdvancedOptions homeserverUrl={HS_URL} />);
        expect(screen.queryByText(/Your browser still identifies itself/)).not.toBeInTheDocument();

        render(<LoginAdvancedOptions homeserverUrl={HS_URL} signInInBrowser />);
        expect(screen.getByText(/Your browser still identifies itself on the sign-in page/)).toBeInTheDocument();
    });
});
