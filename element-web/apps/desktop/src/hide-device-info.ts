/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

/*
 * Haven: the desktop half of "Hide device info from server", a login screen option (see
 * apps/web/src/utils/hideDeviceInfo.ts). While it's on, for the account logged in with it or a login
 * about to use it:
 * - requests to the homeserver (Matrix APIs, its well-known files and OAuth endpoints) carry no
 *   User-Agent at all;
 * - every other request (Element Call, embedded sites, ...) gets a plain Chrome User-Agent, without
 *   the app's own name and version or Electron's.
 *
 * Kept in the app's store, so it applies from the first request after a restart, before the web
 * app has loaded. Logging out turns it off.
 */

import Store from "./store.js";

let hidden: boolean | undefined;

/** Whether device info is currently hidden from the server. */
export function isDeviceInfoHidden(): boolean {
    // Cached: this is read for every request, and the store reads its file on each get.
    hidden ??= Store.instance?.get("hideDeviceInfo") ?? false;
    return hidden;
}

/** Turn hiding on or off, from the web app (or off, when logging out). */
export function setDeviceInfoHidden(hide: boolean): void {
    hidden = hide;
    Store.instance?.set("hideDeviceInfo", hide);
}

/** Paths a homeserver (or its OAuth server) answers on, wherever it is hosted. */
const HOMESERVER_PATH = /^\/(?:_matrix|_synapse)\/|^\/\.well-known\/(?:matrix|openid-configuration)|^\/oauth2\//;

/** Whether a request is for the homeserver's own APIs, which get no User-Agent. */
export function isHomeserverRequest(url: string): boolean {
    try {
        return HOMESERVER_PATH.test(new URL(url).pathname);
    } catch {
        return false;
    }
}

/** Product tokens a plain Chrome User-Agent has; any other (the app's, Electron's) is dropped. */
const CHROME_TOKENS = new Set(["Mozilla", "AppleWebKit", "Chrome", "Safari"]);

/**
 * The User-Agent without the app's and Electron's own product tokens, e.g.
 * "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Haven/0.12.0 Chrome/146.0.0.0 Electron/45.5.0 Safari/537.36"
 * becomes "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36".
 */
export function plainChromeUserAgent(userAgent: string): string {
    // Product tokens ("Name/version") and comments ("(...)") are separated by spaces.
    const parts = userAgent.match(/\([^)]*\)|[^\s()]+/g) ?? [];
    return parts.filter((part) => part.startsWith("(") || CHROME_TOKENS.has(part.split("/")[0])).join(" ");
}

/**
 * The request headers to send with device info hidden: no User-Agent for the homeserver, a plain
 * Chrome one for anything else. Returns the headers unchanged while hiding is off.
 */
export function hideDeviceInfoHeaders<T extends Record<string, string | string[]>>(url: string, headers: T): T {
    if (!isDeviceInfoHidden()) return headers;

    const name = Object.keys(headers).find((key) => key.toLowerCase() === "user-agent");
    if (!name) return headers;

    const { [name]: userAgent, ...rest } = headers;
    if (isHomeserverRequest(url)) return rest as T;
    const value = Array.isArray(userAgent) ? userAgent.join(" ") : userAgent;
    return { ...rest, [name]: plainChromeUserAgent(value) } as T;
}
