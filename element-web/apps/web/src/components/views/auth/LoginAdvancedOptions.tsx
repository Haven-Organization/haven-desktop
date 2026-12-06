/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { type JSX, type ReactNode, useEffect, useId, useState } from "react";

import { ChevronDownIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import { _t } from "../../../languageHandler";
import AccessibleButton from "../elements/AccessibleButton";
import Field from "../elements/Field";
import ToggleSwitch from "../elements/ToggleSwitch";
import PlatformPeg from "../../../PlatformPeg";
import {
    HIDE_DEVICE_INFO_SETTING,
    isHideDeviceInfoForNextLogin,
    setHideDeviceInfoForNextLogin,
} from "../../../utils/hideDeviceInfo";
import {
    getDeviceNameForNextLogin,
    homeserverSupportsSlidingSync,
    isSlidingSyncForNextLogin,
    setDeviceNameForNextLogin,
    setSlidingSyncForNextLogin,
} from "../../../utils/nextLoginOptions";

interface Props {
    /** The homeserver being logged in to, to check whether it supports sliding sync. */
    homeserverUrl: string;
    disabled?: boolean;
    /**
     * Whether signing in happens on a browser page (MAS/OAuth or SSO) rather than a password form. The
     * desktop app can't hide the User-Agent of the browser showing it, only its own after sign-in.
     */
    signInInBrowser?: boolean;
    /** The device name a login sends by default, shown as the device name field's placeholder. */
    defaultDeviceName?: string;
    /** A link shown before "Advanced" on the same line, e.g. "Forgot password?". */
    leading?: ReactNode;
}

function OptionToggle({
    label,
    description,
    checked,
    disabled,
    onChange,
}: {
    label: string;
    description: string;
    checked: boolean;
    disabled?: boolean;
    onChange(checked: boolean): void;
}): JSX.Element {
    const id = useId();
    return (
        <div className="mx_LoginAdvancedOptions_toggle">
            <div className="mx_LoginAdvancedOptions_toggleText">
                <label htmlFor={id}>{label}</label>
                <span className="mx_LoginAdvancedOptions_description">{description}</span>
            </div>
            <ToggleSwitch id={id} title={label} checked={checked} disabled={disabled} onChange={onChange} />
        </div>
    );
}

/**
 * Haven: the login screen's "Advanced" section, with options for the next login: hiding this device's
 * info from the server (desktop only, see utils/hideDeviceInfo.ts), a device name, and sliding sync (see
 * utils/nextLoginOptions.ts).
 */
export default function LoginAdvancedOptions({
    homeserverUrl,
    defaultDeviceName,
    disabled,
    signInInBrowser,
    leading,
}: Props): JSX.Element {
    const [hide, setHide] = useState(isHideDeviceInfoForNextLogin);
    const [deviceName, setDeviceName] = useState(getDeviceNameForNextLogin);
    const [slidingSync, setSlidingSync] = useState(isSlidingSyncForNextLogin);
    // Open from the start if an option is already set, so it can't be set without showing.
    const [expanded, setExpanded] = useState(hide || !!deviceName || slidingSync);
    const [slidingSyncSupported, setSlidingSyncSupported] = useState(false);

    // Desktop only: a browser always sends its own User-Agent (browser, system) and the site it's on,
    // so all the web app could hide is a device name built from that same information.
    const hideSupported = PlatformPeg.get()?.supportsSetting(HIDE_DEVICE_INFO_SETTING) ?? false;

    useEffect(() => {
        const controller = new AbortController();
        setSlidingSyncSupported(false);
        void homeserverSupportsSlidingSync(homeserverUrl, controller.signal).then((supported) => {
            if (controller.signal.aborted) return;
            setSlidingSyncSupported(supported);
            // A choice made for another server doesn't carry over to one without it
            if (!supported && isSlidingSyncForNextLogin()) {
                setSlidingSync(false);
                setSlidingSyncForNextLogin(false);
            }
        });
        return () => controller.abort();
    }, [homeserverUrl]);

    const onHideChange = (checked: boolean): void => {
        setHide(checked);
        setHideDeviceInfoForNextLogin(checked);
    };
    const onDeviceNameChange = (ev: React.ChangeEvent<HTMLInputElement>): void => {
        setDeviceName(ev.target.value);
        setDeviceNameForNextLogin(ev.target.value);
    };
    const onSlidingSyncChange = (checked: boolean): void => {
        setSlidingSync(checked);
        setSlidingSyncForNextLogin(checked);
    };

    return (
        <div className="mx_LoginAdvancedOptions">
            <div className="mx_LoginAdvancedOptions_links">
                {leading}
                <AccessibleButton
                    className="mx_Login_forgot"
                    kind="link"
                    onClick={() => setExpanded(!expanded)}
                    aria-expanded={expanded}
                    disabled={disabled}
                >
                    {_t("auth|advanced_options")}
                    <ChevronDownIcon
                        className={
                            expanded
                                ? "mx_LoginAdvancedOptions_chevron mx_LoginAdvancedOptions_chevron_open"
                                : "mx_LoginAdvancedOptions_chevron"
                        }
                        aria-hidden
                    />
                </AccessibleButton>
            </div>
            {expanded && (
                <div className="mx_LoginAdvancedOptions_options">
                    <Field
                        className="mx_LoginAdvancedOptions_deviceName"
                        type="text"
                        label={_t("auth|device_name_label")}
                        placeholder={hide ? _t("auth|device_name_placeholder_none") : defaultDeviceName}
                        value={deviceName}
                        onChange={onDeviceNameChange}
                        disabled={disabled}
                        autoComplete="off"
                    />
                    {hideSupported && (
                        <OptionToggle
                            label={_t("auth|hide_device_info")}
                            description={
                                signInInBrowser
                                    ? _t("auth|hide_device_info_description_browser")
                                    : _t("auth|hide_device_info_description")
                            }
                            checked={hide}
                            disabled={disabled}
                            onChange={onHideChange}
                        />
                    )}
                    {slidingSyncSupported && (
                        <OptionToggle
                            label={_t("auth|sliding_sync")}
                            description={_t("auth|sliding_sync_description")}
                            checked={slidingSync}
                            disabled={disabled}
                            onChange={onSlidingSyncChange}
                        />
                    )}
                </div>
            )}
        </div>
    );
}
