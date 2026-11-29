/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { type JSX } from "react";
import { render, screen } from "@test-utils";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";

import { RoomListItemNotificationMenu } from "./RoomListItemNotificationMenu";
import { RoomNotifState } from "./RoomNotifs";
import { useMockedViewModel } from "../../../../core/viewmodel";
import type { RoomListItemViewSnapshot } from "./RoomListItemView";
import { defaultSnapshot } from "./default-snapshot";
import { mockedActions as mockCallbacks } from "./mocked-actions";

const havenActions = {
    onSetRoomNotifState: vi.fn(),
    onSetNotificationsOn: vi.fn(),
    onSetNotifPopup: vi.fn(),
    onSetNotifSound: vi.fn(),
};

describe("<RoomListItemNotificationMenu />", () => {
    const renderMenu = (roomNotifState: RoomNotifState = RoomNotifState.AllMessages): ReturnType<typeof render> => {
        const TestComponent = (): JSX.Element => {
            const vm = useMockedViewModel(
                {
                    ...defaultSnapshot,
                    showMoreOptionsMenu: false,
                    showNotificationMenu: true,
                    roomNotifState,
                } as RoomListItemViewSnapshot,
                mockCallbacks,
            );
            return <RoomListItemNotificationMenu vm={vm} />;
        };
        return render(<TestComponent />);
    };

    it("should render the notification menu button", () => {
        renderMenu();
        expect(screen.getByRole("button", { name: "Notification options" })).toBeInTheDocument();
    });

    it("should show muted icon when notifications are muted", () => {
        renderMenu(RoomNotifState.Mute);
        const button = screen.getByRole("button", { name: "Notification options" });
        expect(button.querySelector("svg")).toBeInTheDocument();
    });

    it("should open menu when clicked", async () => {
        const user = userEvent.setup();
        renderMenu();

        const button = screen.getByRole("button", { name: "Notification options" });
        await user.click(button);

        expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    // Haven: notifications On/Off (Off is Mute), the level, then system notifications and sound.
    const openMenu = async (
        snapshot: Partial<RoomListItemViewSnapshot> = {},
        onParentClick?: () => void,
    ): Promise<{ user: ReturnType<typeof userEvent.setup>; actions: typeof havenActions }> => {
        const user = userEvent.setup();
        const actions = { ...havenActions };
        for (const key of Object.keys(actions) as (keyof typeof actions)[]) actions[key].mockClear();
        const TestComponent = (): JSX.Element => {
            const vm = useMockedViewModel(
                {
                    ...defaultSnapshot,
                    showMoreOptionsMenu: false,
                    showNotificationMenu: true,
                    ...snapshot,
                } as RoomListItemViewSnapshot,
                { ...mockCallbacks, ...actions },
            );
            return <RoomListItemNotificationMenu vm={vm} />;
        };
        render(
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
            <div onClick={onParentClick}>
                <TestComponent />
            </div>,
        );
        await user.click(screen.getByRole("button", { name: "Notification options" }));
        return { user, actions };
    };

    it.each([
        ["Match default settings", RoomNotifState.AllMessages],
        ["All messages", RoomNotifState.AllMessagesLoud],
        ["Mentions and keywords", RoomNotifState.MentionsOnly],
    ])("sets the level to %s", async (name, state) => {
        const { user, actions } = await openMenu();
        await user.click(screen.getByRole("menuitemradio", { name }));
        expect(actions.onSetRoomNotifState).toHaveBeenCalledWith(state);
    });

    it.each([RoomNotifState.AllMessages, RoomNotifState.AllMessagesLoud, RoomNotifState.MentionsOnly])(
        "shows the current level, %s, as checked",
        async (roomNotifState) => {
            await openMenu({ roomNotifState });
            const checked = screen
                .getAllByRole("menuitemradio")
                .filter((el) => el.getAttribute("aria-checked") === "true");
            expect(checked).toHaveLength(1);
        },
    );

    it("turns notifications off and on", async () => {
        const { user, actions } = await openMenu();
        await user.click(screen.getByRole("menuitemcheckbox", { name: "Notifications" }));
        expect(actions.onSetNotificationsOn).toHaveBeenCalledWith(false);
    });

    it("greys out the rest while off, showing the level they'll go back to", async () => {
        const { user, actions } = await openMenu({
            roomNotifState: RoomNotifState.Mute,
            notifLevelWhenOn: RoomNotifState.MentionsOnly,
        });
        expect(screen.getByRole("menuitemcheckbox", { name: "Notifications" })).toHaveAttribute(
            "aria-checked",
            "false",
        );
        const mentions = screen.getByRole("menuitemradio", { name: "Mentions and keywords" });
        expect(mentions).toHaveAttribute("aria-checked", "true");
        const isDisabled = (el: HTMLElement): boolean =>
            el.getAttribute("aria-disabled") === "true" || el.hasAttribute("disabled");
        expect(isDisabled(mentions)).toBe(true);
        expect(isDisabled(screen.getByRole("menuitemcheckbox", { name: "Sound" }))).toBe(true);
        await user.click(screen.getByRole("menuitemcheckbox", { name: "Notifications" }));
        expect(actions.onSetNotificationsOn).toHaveBeenCalledWith(true);
    });

    it("turns system notifications and sound off", async () => {
        const { user, actions } = await openMenu({ notifPopup: true, notifSound: true });
        await user.click(screen.getByRole("menuitemcheckbox", { name: "System notifications" }));
        await user.click(screen.getByRole("menuitemcheckbox", { name: "Sound" }));
        expect(actions.onSetNotifPopup).toHaveBeenCalledWith(false);
        expect(actions.onSetNotifSound).toHaveBeenCalledWith(false);
    });

    it("doesn't let a click on an item through to the room list item behind it", async () => {
        const onParentClick = vi.fn();
        const { user } = await openMenu({}, onParentClick);
        onParentClick.mockClear();
        await user.click(screen.getByRole("menuitemradio", { name: "All messages" }));
        await user.click(screen.getByRole("menuitemcheckbox", { name: "Sound" }));
        await user.click(screen.getByRole("menuitemcheckbox", { name: "Notifications" }));
        expect(onParentClick).not.toHaveBeenCalled();
    });
});
