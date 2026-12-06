/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { type JSX, useState } from "react";

import { _t } from "../../../languageHandler";
import AccessibleButton from "../elements/AccessibleButton";
import LabelledCheckbox from "../elements/LabelledCheckbox";
import PlatformPeg from "../../../PlatformPeg";
import {
    HIDE_DEVICE_INFO_SETTING,
    isHideDeviceInfoForNextLogin,
    setHideDeviceInfoForNextLogin,
} from "../../../utils/hideDeviceInfo";

interface Props {
    disabled?: boolean;
}

/**
 * Haven: the login screen's "Advanced" section, with the "Hide device info from server" option for
 * this login (see utils/hideDeviceInfo.ts).
 */
export default function HideDeviceInfoOption({ disabled }: Props): JSX.Element {
    const [hide, setHide] = useState(isHideDeviceInfoForNextLogin);
    // Open from the start if the option is already on, so it can't be on without showing.
    const [expanded, setExpanded] = useState(hide);

    // The desktop app can drop the User-Agent too; a browser always sends its own.
    const hidesUserAgent = PlatformPeg.get()?.supportsSetting(HIDE_DEVICE_INFO_SETTING) ?? false;

    const onChange = (checked: boolean): void => {
        setHide(checked);
        setHideDeviceInfoForNextLogin(checked);
    };

    return (
        <div className="mx_HideDeviceInfoOption">
            <AccessibleButton
                kind="link_inline"
                onClick={() => setExpanded(!expanded)}
                aria-expanded={expanded}
                disabled={disabled}
            >
                {_t("auth|advanced_options")}
            </AccessibleButton>
            {expanded && (
                <LabelledCheckbox
                    value={hide}
                    onChange={onChange}
                    disabled={disabled}
                    label={_t("auth|hide_device_info")}
                    byline={
                        hidesUserAgent
                            ? _t("auth|hide_device_info_description_desktop")
                            : _t("auth|hide_device_info_description")
                    }
                />
            )}
        </div>
    );
}
