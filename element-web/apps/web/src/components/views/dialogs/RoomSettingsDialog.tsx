/*
Copyright 2024 New Vector Ltd.
Copyright 2023 The Matrix.org Foundation C.I.C.
Copyright 2019 New Vector Ltd
Copyright 2019 Michael Telatynski <7t3chguy@gmail.com>

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import { RoomEvent, type Room, RoomStateEvent, type MatrixEvent, EventType } from "matrix-js-sdk/src/matrix";
import {
    AdminIcon,
    GroupIcon,
    LockIcon,
    PollsIcon,
    SettingsIcon,
    VoiceCallIcon,
    NotificationsIcon,
    AdvancedSettingsIcon,
    TreeIcon,
    StickerIcon,
} from "@vector-im/compound-design-tokens/assets/web/icons";

import TabbedView, { Tab } from "../../structures/TabbedView";
import { _t, _td } from "../../../languageHandler";
import AdvancedRoomSettingsTab from "../settings/tabs/room/AdvancedRoomSettingsTab";
import RolesRoomSettingsTab from "../settings/tabs/room/RolesRoomSettingsTab";
import GeneralRoomSettingsTab from "../settings/tabs/room/GeneralRoomSettingsTab";
import SecurityRoomSettingsTab from "../settings/tabs/room/SecurityRoomSettingsTab";
import NotificationSettingsTab from "../settings/tabs/room/NotificationSettingsTab";
import BridgeSettingsTab from "../settings/tabs/room/BridgeSettingsTab";
import EmojiStickersRoomSettingsTab from "../settings/tabs/room/EmojiStickersRoomSettingsTab";
import { MatrixClientPeg } from "../../../MatrixClientPeg";
import dis from "../../../dispatcher/dispatcher";
import SettingsStore from "../../../settings/SettingsStore";
import { UIFeature } from "../../../settings/UIFeature";
import BaseDialog from "./BaseDialog";
import { Action } from "../../../dispatcher/actions";
import { VoipRoomSettingsTab } from "../settings/tabs/room/VoipRoomSettingsTab";
import { type ActionPayload } from "../../../dispatcher/payloads";
import { type NonEmptyArray } from "../../../@types/common";
import { PollHistoryTab } from "../settings/tabs/room/PollHistoryTab";
import ErrorBoundary from "../elements/ErrorBoundary";
import { PeopleRoomSettingsTab } from "../settings/tabs/room/PeopleRoomSettingsTab";
import { SDKContext } from "../../../contexts/SDKContext";
import { type SDKContextClass } from "../../../contexts/SDKContextClass";
import { RoomSettingsTab } from "./RoomSettingsDialog-tab.ts";
import SdkConfig from "../../../SdkConfig";
import { socialRoomKind } from "../../../../../../../src/apps/social/utils/room-classifier";
import {
    type NavigationGuard,
    type NavigationGuardRef,
    SettingsNavigationGuardContext,
} from "../../../contexts/SettingsNavigationGuardContext";
import { isKnockJoinRule } from "../../../utils/room/isKnockJoinRule";
import { ManageAsSelector } from "../../../../../../../src/apps/framework/multiAccount/ManageAsSelector";
import { defaultSender, holdManager } from "../../../../../../../src/apps/framework/multiAccount/sendAs";

interface IProps {
    roomId: string;
    onFinished: (success?: boolean) => void;
    initialTabId?: RoomSettingsTab;
    sdkContext: SDKContextClass;
    /** Haven: see SettingsNavigationGuardContext's own doc - kept in sync with whatever guard a
     *  nested tab registers, so the caller's `onBeforeClose` (passed to Modal.createDialog
     *  alongside this same ref) can consult it when the dialog's own close is attempted from
     *  outside the React tree (e.g. clicking the modal background). */
    navigationGuardRef?: NavigationGuardRef;
}

interface IState {
    room: Room;
    activeTabId: RoomSettingsTab;
    /** Haven: the account managing the room's settings (multiAccount/ManageAsSelector.tsx). */
    manager: string;
}

class RoomSettingsDialog extends React.Component<IProps, IState> {
    private dispatcherRef?: string;
    // Haven: registered by a nested tab (currently only PackEditor.tsx) while it has unsaved
    // changes - see SettingsNavigationGuardContext's own doc.
    private navigationGuard: NavigationGuard | null = null;

    public constructor(props: IProps) {
        super(props);

        const room = this.getRoom();
        this.state = {
            room,
            activeTabId: props.initialTabId || RoomSettingsTab.General,
            manager: defaultSender(MatrixClientPeg.safeGet(), room.roomId),
        };
    }

    // Haven: while another account manages the room, until it's put back or the dialog closes.
    private releaseManager?: () => void;

    private onManagerChange = (manager: string): void => {
        this.releaseManager?.();
        this.releaseManager = undefined;
        if (manager !== defaultSender(MatrixClientPeg.safeGet(), this.state.room.roomId)) {
            this.releaseManager = holdManager(this.state.room.roomId, manager);
        }
        this.setState({ manager });
    };

    public componentDidMount(): void {
        this.dispatcherRef = dis.register(this.onAction);
        MatrixClientPeg.safeGet().on(RoomEvent.Name, this.onRoomName);
        MatrixClientPeg.safeGet().on(RoomStateEvent.Events, this.onStateEvent);
        this.onRoomName();
    }

    public componentDidUpdate(): void {
        if (this.props.roomId !== this.state.room.roomId) {
            const room = this.getRoom();
            this.setState({ room });
        }
    }

    public componentWillUnmount(): void {
        dis.unregister(this.dispatcherRef);
        this.releaseManager?.();

        MatrixClientPeg.get()?.removeListener(RoomEvent.Name, this.onRoomName);
        MatrixClientPeg.get()?.removeListener(RoomStateEvent.Events, this.onStateEvent);
    }

    /**
     * Get room from client
     * @returns Room
     * @throws when room is not found
     */
    private getRoom(): Room {
        const room = MatrixClientPeg.safeGet().getRoom(this.props.roomId)!;

        // something is really wrong if we encounter this
        if (!room) {
            throw new Error(`Cannot find room ${this.props.roomId}`);
        }
        return room;
    }

    private onAction = (payload: ActionPayload): void => {
        // When view changes below us, close the room settings
        // whilst the modal is open this can only be triggered when someone hits Leave Room
        if (payload.action === Action.ViewHomePage) {
            this.props.onFinished(true);
        }
    };

    private onRoomName = (): void => {
        // rerender when the room name changes
        this.forceUpdate();
    };

    private onStateEvent = (event: MatrixEvent): void => {
        if (event.getType() === EventType.RoomJoinRules) this.forceUpdate();
    };

    private onTabChange = (tabId: RoomSettingsTab): void => {
        this.setState({ activeTabId: tabId });
    };

    // Haven: kept in sync with `navigationGuardRef` (when supplied) so the dialog's own close -
    // handled by `onBeforeClose` at the Modal.createDialog call site, outside this component
    // entirely - can consult the same guard a sidebar tab switch below uses. See
    // SettingsNavigationGuardContext's own doc.
    private setNavigationGuard = (guard: NavigationGuard | null): void => {
        this.navigationGuard = guard;
        if (this.props.navigationGuardRef) {
            this.props.navigationGuardRef.current = guard;
        }
    };

    // Haven: sidebar tab switching is an in-tree action (unlike the dialog's own close), so it can
    // just call whatever guard is currently registered directly rather than going through
    // `onBeforeClose`.
    private onGuardedTabChange = (tabId: RoomSettingsTab): void => {
        if (!this.navigationGuard) {
            this.onTabChange(tabId);
            return;
        }
        void this.navigationGuard().then((proceed) => {
            if (proceed) this.onTabChange(tabId);
        });
    };

    private getTabs(): NonEmptyArray<Tab<RoomSettingsTab>> {
        const tabs: Tab<RoomSettingsTab>[] = [];

        tabs.push(
            new Tab(
                RoomSettingsTab.General,
                _td("common|general"),
                <SettingsIcon />,
                <GeneralRoomSettingsTab room={this.state.room} />,
                "RoomSettingsGeneral",
            ),
        );
        tabs.push(
            new Tab(
                RoomSettingsTab.EmojiStickers,
                _td("room_settings|emoji_stickers|title"),
                <StickerIcon />,
                <EmojiStickersRoomSettingsTab
                    room={this.state.room}
                    closeSettingsFn={() => this.props.onFinished(true)}
                />,
            ),
        );
        if (SettingsStore.getValue("feature_ask_to_join") && isKnockJoinRule(this.state.room.getJoinRule())) {
            tabs.push(
                new Tab(
                    RoomSettingsTab.People,
                    _td("common|people"),
                    <GroupIcon />,
                    <PeopleRoomSettingsTab room={this.state.room} />,
                ),
            );
        }
        if (!SdkConfig.get("element_call").disable) {
            tabs.push(
                new Tab(
                    RoomSettingsTab.Voip,
                    _td("settings|voip|title"),
                    <VoiceCallIcon />,
                    <VoipRoomSettingsTab room={this.state.room} />,
                ),
            );
        }
        tabs.push(
            new Tab(
                RoomSettingsTab.Security,
                _td("room_settings|security|title"),
                <LockIcon />,
                <SecurityRoomSettingsTab room={this.state.room} closeSettingsFn={() => this.props.onFinished(true)} />,
                "RoomSettingsSecurityPrivacy",
            ),
        );
        tabs.push(
            new Tab(
                RoomSettingsTab.Roles,
                _td("room_settings|permissions|title"),
                <AdminIcon />,
                <RolesRoomSettingsTab room={this.state.room} />,
                "RoomSettingsRolesPermissions",
            ),
        );
        tabs.push(
            new Tab(
                RoomSettingsTab.Notifications,
                _td("notifications|enable_prompt_toast_title"),
                <NotificationsIcon />,
                <NotificationSettingsTab
                    roomId={this.state.room.roomId}
                    closeSettingsFn={() => this.props.onFinished(true)}
                />,
                "RoomSettingsNotifications",
            ),
        );

        if (SettingsStore.getValue("feature_bridge_state")) {
            tabs.push(
                new Tab(
                    RoomSettingsTab.Bridges,
                    _td("room_settings|bridges|title"),
                    <TreeIcon />,
                    <BridgeSettingsTab room={this.state.room} />,
                    "RoomSettingsBridges",
                ),
            );
        }

        tabs.push(
            new Tab(
                RoomSettingsTab.PollHistory,
                _td("right_panel|polls_button"),
                <PollsIcon />,
                <PollHistoryTab room={this.state.room} onFinished={() => this.props.onFinished(true)} />,
            ),
        );

        if (SettingsStore.getValue(UIFeature.AdvancedSettings)) {
            tabs.push(
                new Tab(
                    RoomSettingsTab.Advanced,
                    _td("common|advanced"),
                    <AdvancedSettingsIcon />,
                    <AdvancedRoomSettingsTab
                        room={this.state.room}
                        closeSettingsFn={() => this.props.onFinished(true)}
                    />,
                    "RoomSettingsAdvanced",
                ),
            );
        }

        return tabs as NonEmptyArray<Tab<RoomSettingsTab>>;
    }

    public render(): React.ReactNode {
        const roomName = this.state.room.name;
        // haven apps-framework patch: "Room Settings" -> "Profile Settings"/"Group Settings" for a
        // Social room, leaving the stock title untouched for a regular room.
        const kind = socialRoomKind(this.state.room);
        const title =
            kind === "profile"
                ? `Profile Settings - ${roomName}`
                : kind === "group"
                  ? `Group Settings - ${roomName}`
                  : _t("room_settings|title", { roomName });
        return (
            <SDKContext.Provider value={this.props.sdkContext}>
                <SettingsNavigationGuardContext.Provider value={{ setGuard: this.setNavigationGuard }}>
                    <BaseDialog
                        className="mx_RoomSettingsDialog"
                        hasCancel={true}
                        onFinished={this.props.onFinished}
                        title={title}
                    >
                        <ManageAsSelector
                            room={this.state.room}
                            value={this.state.manager}
                            onChange={this.onManagerChange}
                        />
                        {/* Haven: keyed by the managing account, so each tab works out again what it may change */}
                        <div className="mx_SettingsDialog_content" key={this.state.manager}>
                            <TabbedView
                                tabs={this.getTabs()}
                                activeTabId={this.state.activeTabId}
                                screenName="RoomSettings"
                                onChange={this.onGuardedTabChange}
                            />
                        </div>
                    </BaseDialog>
                </SettingsNavigationGuardContext.Provider>
            </SDKContext.Provider>
        );
    }
}

const WrappedRoomSettingsDialog: React.FC<IProps> = (props) => (
    <ErrorBoundary>
        <RoomSettingsDialog {...props} />
    </ErrorBoundary>
);

export default WrappedRoomSettingsDialog;
