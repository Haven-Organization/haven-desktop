/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

/*
 * Haven: "Hide device info from server", an option on the login screen.
 *
 * It applies to the next login only. An account logged in with it is remembered until it logs out,
 * and for that account:
 * - the login sends no device display name, and any name the server gave the device anyway (OAuth or
 *   SSO) is cleared once logged in;
 * - on desktop, requests to the homeserver carry no User-Agent and everything else gets a plain
 *   Chrome one, without the app's name and version. Browsers can't change their User-Agent, so the
 *   web app hides only the device name.
 */

import { logger } from "matrix-js-sdk/src/logger";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import PlatformPeg from "../PlatformPeg";

/** The desktop app's setting that strips the User-Agent (see apps/desktop/src/hide-device-info.ts). */
export const HIDE_DEVICE_INFO_SETTING = "Electron.hideDeviceInfo";

const NEXT_LOGIN_KEY = "haven_hide_device_info_next_login";
const HIDDEN_USERS_KEY = "haven_hide_device_info_users";

/** Whether the next login will hide this device's info. */
export function isHideDeviceInfoForNextLogin(): boolean {
    return window.localStorage?.getItem(NEXT_LOGIN_KEY) === "true";
}

/** Turn the option on or off for the next login. */
export function setHideDeviceInfoForNextLogin(hide: boolean): void {
    if (hide) {
        window.localStorage?.setItem(NEXT_LOGIN_KEY, "true");
    } else {
        window.localStorage?.removeItem(NEXT_LOGIN_KEY);
    }
    // Requests made while logging in (OAuth's token exchange, for example) should already be covered.
    void syncPlatform(hide);
}

/**
 * Read the next-login option and turn it off, as a login that uses it starts. Called before a fresh
 * login clears local storage, which would otherwise lose it.
 */
export function takeHideDeviceInfoForNextLogin(): boolean {
    const hide = isHideDeviceInfoForNextLogin();
    window.localStorage?.removeItem(NEXT_LOGIN_KEY);
    return hide;
}

function hiddenUsers(): string[] {
    try {
        const users = JSON.parse(window.localStorage?.getItem(HIDDEN_USERS_KEY) ?? "[]");
        return Array.isArray(users) ? users.filter((u): u is string => typeof u === "string") : [];
    } catch {
        return [];
    }
}

/** Whether this account was logged in with its device info hidden. */
export function isDeviceInfoHidden(userId: string): boolean {
    return hiddenUsers().includes(userId);
}

/** Remember that this account was logged in with its device info hidden. */
export function markDeviceInfoHidden(userId: string): void {
    const users = hiddenUsers();
    if (!users.includes(userId)) users.push(userId);
    window.localStorage?.setItem(HIDDEN_USERS_KEY, JSON.stringify(users));
}

/**
 * The device display name to send with a login: none at all when the option is on for this login.
 */
export function deviceDisplayNameForLogin(defaultName?: string): string | undefined {
    return isHideDeviceInfoForNextLogin() ? undefined : defaultName;
}

/**
 * Tell the desktop app whether to hide the User-Agent, for the logged-in account (or for a login
 * about to happen). Does nothing on the web.
 */
export async function syncPlatform(hide: boolean): Promise<void> {
    const platform = PlatformPeg.get();
    if (!platform?.supportsSetting(HIDE_DEVICE_INFO_SETTING)) return;
    try {
        await platform.setSettingValue(HIDE_DEVICE_INFO_SETTING, hide);
    } catch (e) {
        logger.warn("Couldn't update the desktop app's hide device info setting", e);
    }
}

/** Bring the desktop app in line with this account, when a session starts or is restored. */
export function syncPlatformForUser(userId: string): Promise<void> {
    return syncPlatform(isDeviceInfoHidden(userId) || isHideDeviceInfoForNextLogin());
}

/**
 * Clear a display name the server gave this device anyway, as OAuth and SSO servers can name it
 * from the app's name or the browser.
 */
export async function clearServerDeviceName(client: MatrixClient): Promise<void> {
    const deviceId = client.getDeviceId();
    if (!deviceId) return;
    try {
        const device = await client.getDevice(deviceId);
        if (device.display_name) {
            await client.setDeviceDetails(deviceId, { display_name: "" });
        }
    } catch (e) {
        logger.warn("Couldn't clear this device's display name", e);
    }
}
