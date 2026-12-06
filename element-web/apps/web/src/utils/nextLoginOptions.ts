/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

/*
 * Haven: the login screen's "Advanced" options other than "Hide device info from server" (see
 * hideDeviceInfo.ts). Each applies to the next login only:
 * - a device name of the user's choosing, sent with the login (or set once logged in, when the server
 *   names the device itself, as OAuth servers do);
 * - sliding sync, turned on for the new session if the server supports it. Like the labs setting it
 *   sets, it stays on until logging out.
 */

import { logger } from "matrix-js-sdk/src/logger";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import SettingsStore from "../settings/SettingsStore";
import { SettingLevel } from "../settings/SettingLevel";
import { SlidingSyncManager } from "../SlidingSyncManager";

const DEVICE_NAME_KEY = "haven_device_name_next_login";
const SLIDING_SYNC_KEY = "haven_sliding_sync_next_login";

/** The unstable feature a homeserver advertises for (simplified) sliding sync. */
export const SLIDING_SYNC_FEATURE = "org.matrix.simplified_msc3575";

/** The device name chosen for the next login, or "" to use the usual one. */
export function getDeviceNameForNextLogin(): string {
    return window.localStorage?.getItem(DEVICE_NAME_KEY)?.trim() ?? "";
}

/** Choose a device name for the next login; "" to use the usual one. */
export function setDeviceNameForNextLogin(name: string): void {
    if (name.trim()) {
        window.localStorage?.setItem(DEVICE_NAME_KEY, name);
    } else {
        window.localStorage?.removeItem(DEVICE_NAME_KEY);
    }
}

/** Whether the next login turns on sliding sync. */
export function isSlidingSyncForNextLogin(): boolean {
    return window.localStorage?.getItem(SLIDING_SYNC_KEY) === "true";
}

/** Turn sliding sync on or off for the next login. */
export function setSlidingSyncForNextLogin(on: boolean): void {
    if (on) {
        window.localStorage?.setItem(SLIDING_SYNC_KEY, "true");
    } else {
        window.localStorage?.removeItem(SLIDING_SYNC_KEY);
    }
}

export interface NextLoginOptions {
    deviceName: string;
    slidingSync: boolean;
}

/**
 * Read the next-login options and clear them, as a login that uses them starts. Called before a fresh
 * login clears local storage, which would otherwise lose them.
 */
export function takeNextLoginOptions(): NextLoginOptions {
    const options = { deviceName: getDeviceNameForNextLogin(), slidingSync: isSlidingSyncForNextLogin() };
    window.localStorage?.removeItem(DEVICE_NAME_KEY);
    window.localStorage?.removeItem(SLIDING_SYNC_KEY);
    return options;
}

/** Whether a homeserver supports sliding sync, from its /versions (false if it can't be reached). */
export async function homeserverSupportsSlidingSync(homeserverUrl: string, signal?: AbortSignal): Promise<boolean> {
    try {
        const response = await fetch(`${homeserverUrl.replace(/\/+$/, "")}/_matrix/client/versions`, { signal });
        if (!response.ok) return false;
        const versions = await response.json();
        return versions?.unstable_features?.[SLIDING_SYNC_FEATURE] === true;
    } catch {
        return false;
    }
}

/**
 * Turn on sliding sync for a session about to start, if its server supports it. Called before the
 * client starts, which reads the setting.
 */
export async function enableSlidingSyncForLogin(client: MatrixClient): Promise<void> {
    if (!(await SlidingSyncManager.instance.nativeSlidingSyncSupport(client))) {
        logger.warn("Sliding sync was chosen for this login, but the server doesn't support it");
        return;
    }
    await SettingsStore.setValue("feature_simplified_sliding_sync", null, SettingLevel.DEVICE, true);
}

/**
 * Give this device the display name it should have ("" for none), if the server named it otherwise,
 * as OAuth and SSO servers can from the app's name or the browser.
 */
export async function setServerDeviceName(client: MatrixClient, name: string): Promise<void> {
    const deviceId = client.getDeviceId();
    if (!deviceId) return;
    try {
        const device = await client.getDevice(deviceId);
        if ((device.display_name ?? "") !== name) {
            await client.setDeviceDetails(deviceId, { display_name: name });
        }
    } catch (e) {
        logger.warn("Couldn't set this device's display name", e);
    }
}
