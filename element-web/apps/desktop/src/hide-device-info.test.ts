/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

const { store } = vi.hoisted(() => ({
    store: new Map<string, unknown>(),
}));

vi.mock("./store.js", () => ({
    default: {
        instance: {
            get: (key: string) => store.get(key),
            set: (key: string, value: unknown) => store.set(key, value),
        },
    },
}));

const ELECTRON_UA =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Haven/0.12.0 Chrome/146.0.0.0 Electron/45.5.0 Safari/537.36";
const CHROME_UA =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36";

describe("hide-device-info", () => {
    let mod: typeof import("./hide-device-info.js");

    beforeEach(async () => {
        store.clear();
        vi.resetModules();
        mod = await import("./hide-device-info.js");
    });

    it("starts from the stored setting, so it applies before the web app has loaded", async () => {
        store.set("hideDeviceInfo", true);
        vi.resetModules();
        mod = await import("./hide-device-info.js");

        expect(mod.isDeviceInfoHidden()).toBe(true);
    });

    it("stores the setting when it changes", () => {
        mod.setDeviceInfoHidden(true);
        expect(store.get("hideDeviceInfo")).toBe(true);
        expect(mod.isDeviceInfoHidden()).toBe(true);

        mod.setDeviceInfoHidden(false);
        expect(store.get("hideDeviceInfo")).toBe(false);
        expect(mod.isDeviceInfoHidden()).toBe(false);
    });

    it("leaves headers alone while hiding is off", () => {
        const headers = { "User-Agent": ELECTRON_UA };
        expect(mod.hideDeviceInfoHeaders("https://matrix.example.org/_matrix/client/v3/sync", headers)).toBe(headers);
    });

    it.each([
        "https://matrix.example.org/_matrix/client/v3/login",
        "https://example.org/_matrix/client/v1/media/download/example.org/abc",
        "https://matrix.example.org/_synapse/admin/v1/server_version",
        "https://example.org/.well-known/matrix/client",
        "https://auth.example.org/.well-known/openid-configuration",
        "https://auth.example.org/oauth2/token",
    ])("sends no User-Agent to the homeserver: %s", (url) => {
        mod.setDeviceInfoHidden(true);

        const headers = mod.hideDeviceInfoHeaders(url, { "User-Agent": ELECTRON_UA, "Accept": "*/*" });

        expect(headers).toEqual({ Accept: "*/*" });
    });

    it("sends a plain Chrome User-Agent anywhere else", () => {
        mod.setDeviceInfoHidden(true);

        const headers = mod.hideDeviceInfoHeaders("https://call.example.org/livekit/jwt/sfu/get", {
            "user-agent": ELECTRON_UA,
        });

        expect(headers).toEqual({ "user-agent": CHROME_UA });
    });

    it("drops only the app's and Electron's own product tokens", () => {
        expect(mod.plainChromeUserAgent(ELECTRON_UA)).toBe(CHROME_UA);
        expect(mod.plainChromeUserAgent(CHROME_UA)).toBe(CHROME_UA);
    });

    it("leaves a request without a User-Agent alone", () => {
        mod.setDeviceInfoHidden(true);
        const headers = { Accept: "*/*" };
        expect(mod.hideDeviceInfoHeaders("https://example.org/_matrix/client/v3/sync", headers)).toBe(headers);
    });
});
