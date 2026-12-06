/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { useState, type JSX } from "react";
import { CheckboxMenuItem, IconButton, Menu, RadioMenuItem, Separator, ToggleMenuItem } from "@vector-im/compound-web";
import { NotificationsSolidIcon, NotificationsOffSolidIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import { _t } from "../../../../core/i18n/i18n";
import { RoomNotifState } from "./RoomNotifs";
import { useViewModel, type ViewModel } from "../../../../core/viewmodel";
import type { RoomListItemViewSnapshot, RoomListItemViewActions } from "./RoomListItemView";
import styles from "./RoomListItemNotificationMenu.module.css";

/**
 * View model type for room list item
 */
export type RoomListItemViewModel = ViewModel<RoomListItemViewSnapshot, RoomListItemViewActions>;

/**
 * Props for RoomListItemNotificationMenu component
 */
export interface RoomListItemNotificationMenuProps {
    /** The room item view model */
    vm: RoomListItemViewModel;
    /** Reports the popover opening and closing to the row, which keeps the hover menu mounted meanwhile */
    onOpenChange?: (open: boolean) => void;
}

/**
 * The notification settings menu for room list items.
 *
 * Haven: laid out as notifications On/Off (Off is the stock "Mute room"), then the level they're on
 * at, then whether they show a system notification and play a sound. While off, the rest is
 * greyed out, showing the level they'll go back to. Choices keep the menu open, so several can be
 * changed in one go.
 */
export function RoomListItemNotificationMenu({ vm, onOpenChange }: RoomListItemNotificationMenuProps): JSX.Element {
    const snapshot = useViewModel(vm);
    const [open, setOpen] = useState(false);
    // Haven: whether the menu is being used with the pointer, which hides the focus ring.
    const [usingPointer, setUsingPointer] = useState(true);
    const isMuted = snapshot.roomNotifState === RoomNotifState.Mute;
    const level = isMuted ? (snapshot.notifLevelWhenOn ?? RoomNotifState.AllMessages) : snapshot.roomNotifState;

    // Keeps the menu open, and the click away from the room list item behind it.
    const keepOpen =
        (action: () => void) =>
        (e: Event): void => {
            e.preventDefault();
            action();
        };
    const stopClick = (evt: React.MouseEvent): void => evt.stopPropagation();

    const levelItem = (state: RoomNotifState, label: string): JSX.Element => (
        <RadioMenuItem
            label={label}
            checked={level === state}
            disabled={isMuted}
            onSelect={keepOpen(() => vm.onSetRoomNotifState(state))}
        />
    );

    const onMenuOpenChange = (open: boolean): void => {
        setOpen(open);
        onOpenChange?.(open);
    };

    return (
        <Menu
            open={open}
            onOpenChange={onMenuOpenChange}
            title={_t("room_list|notification_options")}
            showTitle={false}
            align="start"
            trigger={
                <IconButton
                    size="24px"
                    style={{ padding: "2px" }}
                    tooltip={_t("room_list|notification_options")}
                    aria-label={_t("room_list|notification_options")}
                >
                    {isMuted ? <NotificationsOffSolidIcon /> : <NotificationsSolidIcon />}
                </IconButton>
            }
        >
            <div
                // We don't want keyboard navigation events to bubble up to the ListView changing the focused item
                onKeyDown={(e) => {
                    e.stopPropagation();
                    setUsingPointer(false);
                }}
                onPointerMove={() => setUsingPointer(true)}
                className={usingPointer ? styles.pointer : undefined}
                // Haven: nor clicks to the room list item, which would open whatever room is under
                // the pointer. RadioMenuItem and CheckboxMenuItem don't pass an onClick on, so it's
                // stopped here for every item.
                onClick={stopClick}
            >
                <ToggleMenuItem
                    Icon={NotificationsSolidIcon}
                    label={_t("room_list|notifications_on")}
                    checked={!isMuted}
                    onSelect={keepOpen(() =>
                        vm.onSetNotificationsOn
                            ? vm.onSetNotificationsOn(isMuted)
                            : vm.onSetRoomNotifState(isMuted ? RoomNotifState.AllMessages : RoomNotifState.Mute),
                    )}
                />
                <Separator />
                {levelItem(RoomNotifState.AllMessages, _t("notifications|default_settings"))}
                {levelItem(RoomNotifState.AllMessagesLoud, _t("notifications|all_messages"))}
                {levelItem(RoomNotifState.MentionsOnly, _t("notifications|mentions_keywords"))}
                {(vm.onSetNotifPopup || vm.onSetNotifSound) && <Separator />}
                {vm.onSetNotifPopup && (
                    <CheckboxMenuItem
                        label={_t("room_list|notification_popup")}
                        checked={snapshot.notifPopup ?? true}
                        disabled={isMuted}
                        onSelect={keepOpen(() => vm.onSetNotifPopup?.(!(snapshot.notifPopup ?? true)))}
                    />
                )}
                {vm.onSetNotifSound && (
                    <CheckboxMenuItem
                        label={_t("room_list|notification_sound")}
                        checked={snapshot.notifSound ?? true}
                        disabled={isMuted}
                        onSelect={keepOpen(() => vm.onSetNotifSound?.(!(snapshot.notifSound ?? true)))}
                    />
                )}
            </div>
        </Menu>
    );
}
