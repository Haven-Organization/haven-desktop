/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { type ComponentProps, type JSX } from "react";
import { Button, Tooltip } from "@vector-im/compound-web";
import { ListViewIcon, VisibilityOffIcon, VisibilityOnIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import { useRovingTabIndex } from "../../../../element-web/apps/web/src/accessibility/RovingTabIndex";
import Toolbar from "../../../../element-web/apps/web/src/accessibility/Toolbar";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { _t } from "../../../../element-web/apps/web/src/languageHandler";
import {
    getMediaVisibility,
    setMediaVisibility,
} from "../../../../element-web/apps/web/src/utils/media/mediaVisibility";
import { type MediaGroup } from "./mediaGroups";

interface ActionProps {
    label: string;
    icon: ComponentProps<typeof Button>["Icon"];
    onClick: () => void;
}

function GroupAction({ label, icon, onClick }: ActionProps): JSX.Element {
    const [onFocus, isActive, ref] = useRovingTabIndex<HTMLButtonElement>();
    return (
        <Tooltip description={label} placement="top">
            <Button
                ref={ref}
                kind="tertiary"
                size="md"
                iconOnly
                Icon={icon}
                aria-label={label}
                tabIndex={isActive ? 0 : -1}
                onFocus={onFocus}
                onClick={(ev) => {
                    ev.stopPropagation();
                    onClick();
                }}
            />
        </Tooltip>
    );
}

/**
 * The bar shown when hovering over messages shown as a gallery, in place of a message's own: only
 * what applies to all of them.
 */
export function MediaGroupActionBar({ group }: { group: MediaGroup }): JSX.Element {
    const client = useMatrixClientContext();
    // Read again below, for each message.
    useSettingValue("mediaPreviewConfig", group.events[0].getRoomId());
    useSettingValue("showMediaEventIds");
    const visible = group.events.filter((event) => getMediaVisibility(event, client));
    const hidden = !visible.length;

    // Hides those still showing, or shows them all once none are.
    const onToggle = async (): Promise<void> => {
        // One at a time, as each adds to the same setting.
        for (const event of hidden ? group.events : visible) await setMediaVisibility(event, hidden);
    };

    return (
        <Toolbar
            className="mx_MessageActionBar haven_MediaGroupActionBar"
            aria-label={_t("timeline|m.gallery|actions")}
            aria-live="off"
        >
            <GroupAction
                label={_t(hidden ? "action|show" : "action|hide")}
                icon={hidden ? VisibilityOnIcon : VisibilityOffIcon}
                onClick={() => void onToggle()}
            />
            {group.onExpand && (
                <GroupAction label={_t("timeline|m.gallery|expand")} icon={ListViewIcon} onClick={group.onExpand} />
            )}
        </Toolbar>
    );
}
