/*
Copyright 2024 New Vector Ltd.
Copyright 2015-2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type ClipboardEvent, Suspense } from "react";
import {
    ClientEvent,
    type MatrixClient,
    type MatrixEvent,
    RoomStateEvent,
    type MatrixError,
    type IUsageLimit,
    type SyncStateData,
    SyncState,
    EventType,
    ProfileKeyTimezone,
    ProfileKeyMSC4175Timezone,
} from "matrix-js-sdk/src/matrix";
import { type MatrixCall } from "matrix-js-sdk/src/webrtc/call";
import classNames from "classnames";
import { GroupView, SeparatorView, Panel, LeftResizablePanelView } from "@element-hq/web-shared-components";

import { isOnlyCtrlOrCmdKeyEvent, Key } from "../../Keyboard";
import PageTypes from "../../PageTypes";
import MediaDeviceHandler from "../../MediaDeviceHandler";
import dis from "../../dispatcher/dispatcher";
import { type IMatrixClientCreds } from "../../utils/createMatrixClient";
import SettingsStore from "../../settings/SettingsStore";
import { ReactionPillSize } from "../../settings/enums/ReactionPillSize";
import { SettingLevel } from "../../settings/SettingLevel";
import PlatformPeg from "../../PlatformPeg";
import { hideToast as hideServerLimitToast, showToast as showServerLimitToast } from "../../toasts/ServerLimitToast";
import { Action } from "../../dispatcher/actions";
import LeftPanel from "./LeftPanel";
import ResizeHandle from "../views/elements/ResizeHandle";
import Resizer from "../../resizer/resizer";
import { CollapseDistributor, type ICollapseConfig, CollapseItem, LEGACY_ROOM_LIST_AVAILABLE } from "legacy-room-list";
import { BackdropPanel } from "../views/rooms/BackdropPanel";
import { type ViewRoomDeltaPayload } from "../../dispatcher/payloads/ViewRoomDeltaPayload";
import NonUrgentToastContainer from "./NonUrgentToastContainer";
import { type IOOBData, type IThreepidInvite } from "../../stores/ThreepidInviteStore";
import Modal from "../../Modal";
import { getKeyBindingsManager } from "../../KeyBindingsManager";
import { type IOpts } from "../../createRoom";
import SpacePanel from "../views/spaces/SpacePanel";
import { LegacyCallHandlerEvent } from "../../LegacyCallHandler";
import AudioFeedArrayForLegacyCall from "../views/voip/AudioFeedArrayForLegacyCall";
import { OwnProfileStore } from "../../stores/OwnProfileStore";
import { UPDATE_EVENT } from "../../stores/AsyncStore";
import { RoomView } from "./RoomView";
import ToastContainer from "./ToastContainer";
import UserView from "./UserView";
import { mediaFromMxc } from "../../customisations/Media";
import { UserTab } from "../views/dialogs/UserTab";
import { type OpenToTabPayload } from "../../dispatcher/payloads/OpenToTabPayload";
import { TimelineRenderingType } from "../../contexts/RoomContext";
import { KeyBindingAction } from "../../accessibility/KeyboardShortcuts";
import { type SwitchSpacePayload } from "../../dispatcher/payloads/SwitchSpacePayload";
import LeftPanelLiveShareWarning from "../views/beacon/LeftPanelLiveShareWarning";
import HomePage from "./HomePage";
import { PipContainer } from "./PipContainer";
import { MediaPipView } from "../views/elements/MediaPipView";
import { monitorSyncedPushRules } from "../../utils/pushRules/monitorSyncedPushRules";
import { MatrixClientContextProvider } from "./MatrixClientContextProvider";
import { Landmark, LandmarkNavigation } from "../../accessibility/LandmarkNavigation";
import { ModuleApi } from "../../modules/Api.ts";
import { SDKContext } from "../../contexts/SDKContext.ts";
import { ResizerViewModel } from "../../viewmodels/structures/ResizerViewModel.ts";
// haven apps-framework patch
import { getAppByHomeAction } from "../../../../../../src/apps/framework/registry";
import { AppPopoutHost } from "../../../../../../src/apps/framework/appPopout/AppPopoutHost";
import { UserMenuPortalContext } from "../../../../../../src/apps/framework/UserMenuPortalContext";
import {
    installJKMenuNavigation,
    uninstallJKMenuNavigation,
} from "../../../../../../src/apps/framework/jkMenuNavigation";
import { startPostRelationMemory } from "../../../../../../src/apps/social/utils/postRelationMemory";
import { startDmInviteRecording } from "../../../../../../src/apps/framework/dmInvites";

// We need to fetch each pinned message individually (if we don't already have it)
// so each pinned message may trigger a request. Limit the number per room for sanity.
// NB. this is just for server notices rather than pinned messages in general.
const MAX_PINNED_NOTICES_PER_ROOM = 2;

// Used to find the closest inputable thing. Because of how our composer works,
// your caret might be within a paragraph/font/div/whatever within the
// contenteditable rather than directly in something inputable.
function getInputableElement(el: HTMLElement): HTMLElement | null {
    return el.closest("input, textarea, select, [contenteditable=true]");
}

interface IProps {
    matrixClient: MatrixClient;
    // Called with the credentials of a registered user (if they were a ROU that
    // transitioned to PWLU)
    onRegistered: (this: void, credentials: IMatrixClientCreds) => Promise<MatrixClient>;
    hideToSRUsers: boolean;

    page_type?: string;
    threepidInvite?: IThreepidInvite;
    roomOobData?: IOOBData;
    currentRoomId: string | null;
    currentUserId: string | null;
    justRegistered?: boolean;
    roomJustCreatedOpts?: IOpts;
    forceTimeline?: boolean; // see props on MatrixChat
    collapseLhs: boolean;
}

interface IState {
    syncErrorData?: SyncStateData;
    usageLimitDismissed: boolean;
    usageLimitEventContent?: IUsageLimit;
    usageLimitEventTs?: number;
    useCompactLayout: boolean;
    // Haven: see _ReactionPillSize.pcss's own doc.
    reactionPillSizeNormal: boolean;
    activeCalls: Array<MatrixCall>;
    backgroundImage?: string;
    // haven apps-framework patch: portal target rendered by LeftPanel next to the search bar, used
    // to relocate the top-left UserMenu there when the spaces bar is hidden (see SpacePanel.tsx).
    userMenuPortalTarget?: HTMLDivElement | null;
}

const NEW_ROOM_LIST_MIN_WIDTH = 224;

/**
 * This is what our MatrixChat shows when we are logged in. The precise view is
 * determined by the page_type property.
 *
 * Currently, it's very tightly coupled with MatrixChat. We should try to do
 * something about that.
 *
 * Components mounted below us can access the matrix client via the react context.
 */
class LoggedInView extends React.Component<IProps, IState> {
    public static displayName = "LoggedInView";

    protected readonly _matrixClient: MatrixClient;
    // haven: stops recording where Social posts sit (see postRelationMemory.ts).
    private stopPostRelationMemory?: () => void;
    private stopDmInviteRecording?: () => void; // haven patch: dmInvites.ts
    protected readonly _roomView: React.RefObject<RoomView | null>;
    protected readonly _resizeContainer: React.RefObject<HTMLDivElement | null>;
    protected readonly resizeHandler: React.RefObject<HTMLDivElement | null>;
    protected resizer?: Resizer<ICollapseConfig, CollapseItem>;
    protected layoutWatcherRef?: string;
    protected compactLayoutWatcherRef?: string;
    // Haven: see _ReactionPillSize.pcss's own doc.
    protected reactionPillSizeWatcherRef?: string;
    protected backgroundImageWatcherRef?: string;
    protected timezoneProfileUpdateRef?: string[];

    private resizerViewModel?: ResizerViewModel;

    public static contextType = SDKContext;
    declare public context: React.ContextType<typeof SDKContext>;

    public constructor(props: IProps, context: React.ContextType<typeof SDKContext>) {
        super(props, context);

        this.state = {
            syncErrorData: undefined,
            // use compact timeline view
            useCompactLayout: SettingsStore.getValue("useCompactLayout"),
            reactionPillSizeNormal: SettingsStore.getValue("Haven.reactionPillSize") === ReactionPillSize.Normal,
            usageLimitDismissed: false,
            activeCalls: context.legacyCallHandler.getAllActiveCalls(),
        };

        // stash the MatrixClient in case we log out before we are unmounted
        this._matrixClient = this.props.matrixClient;

        void MediaDeviceHandler.loadDevices();

        this._roomView = React.createRef();
        this._resizeContainer = React.createRef();
        this.resizeHandler = React.createRef();
    }

    public componentDidMount(): void {
        document.addEventListener("keydown", this.onNativeKeyDown, false);
        // haven apps-framework patch
        installJKMenuNavigation();
        this.stopPostRelationMemory = startPostRelationMemory(this._matrixClient);
        this.stopDmInviteRecording = startDmInviteRecording(this._matrixClient);
        this.context.legacyCallHandler.addListener(LegacyCallHandlerEvent.CallState, this.onCallState);

        void this.updateServerNoticeEvents();

        this._matrixClient.on(ClientEvent.AccountData, this.onAccountData);
        // check push rules on start up as well
        void monitorSyncedPushRules(this._matrixClient.getAccountData(EventType.PushRules), this._matrixClient);
        this._matrixClient.on(ClientEvent.Sync, this.onSync);
        // Call `onSync` with the current state as well
        this.onSync(this._matrixClient.getSyncState(), null, this._matrixClient.getSyncStateData() ?? undefined);
        this._matrixClient.on(RoomStateEvent.Events, this.onRoomStateEvents);

        this.layoutWatcherRef = SettingsStore.watchSetting("layout", null, this.onCompactLayoutChanged);
        this.compactLayoutWatcherRef = SettingsStore.watchSetting(
            "useCompactLayout",
            null,
            this.onCompactLayoutChanged,
        );
        this.reactionPillSizeWatcherRef = SettingsStore.watchSetting(
            "Haven.reactionPillSize",
            null,
            this.onReactionPillSizeChanged,
        );
        this.backgroundImageWatcherRef = SettingsStore.watchSetting(
            "RoomList.backgroundImage",
            null,
            this.refreshBackgroundImage,
        );

        this.timezoneProfileUpdateRef = [
            SettingsStore.watchSetting("userTimezonePublish", null, this.onTimezoneUpdate),
            SettingsStore.watchSetting("userTimezone", null, this.onTimezoneUpdate),
        ];
        // Call this initially to ensure that we set the correct timezone, if the
        // system time has changed between sessions.
        void this.onTimezoneUpdate();

        OwnProfileStore.instance.on(UPDATE_EVENT, this.refreshBackgroundImage);
        void this.refreshBackgroundImage();

        this.loadResizer();
    }

    public componentDidUpdate(prevProps: Readonly<IProps>): void {
        if (prevProps.page_type !== this.props.page_type) {
            this.loadResizer();
        }
    }

    // haven apps-framework patch
    private setUserMenuPortalTarget = (node: HTMLDivElement | null): void => {
        this.setState({ userMenuPortalTarget: node });
    };

    private getResizerViewModel(): ResizerViewModel {
        if (!this.resizerViewModel) {
            this.resizerViewModel = new ResizerViewModel(this.context.callStore);
        }
        return this.resizerViewModel;
    }

    private disposeResizerViewModel(): void {
        this.resizerViewModel?.dispose();
        this.resizerViewModel = undefined;
    }

    private onTimezoneUpdate = async (): Promise<void> => {
        // TODO: In a future app release, remove support for legacy key.
        if (!SettingsStore.getValue("userTimezonePublish")) {
            // Ensure it's deleted
            try {
                await this._matrixClient.deleteExtendedProfileProperty(ProfileKeyMSC4175Timezone);
                await this._matrixClient.deleteExtendedProfileProperty(ProfileKeyTimezone);
            } catch (ex) {
                console.warn("Failed to delete timezone from user profile", ex);
            }
            return;
        }
        const currentTimezone =
            SettingsStore.getValue("userTimezone") ||
            // If the timezone is empty, then use the browser timezone.
            // eslint-disable-next-line new-cap
            Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (!currentTimezone || typeof currentTimezone !== "string") {
            return;
        }
        try {
            await this._matrixClient.setExtendedProfileProperty(ProfileKeyTimezone, currentTimezone);
            await this._matrixClient.setExtendedProfileProperty(ProfileKeyMSC4175Timezone, currentTimezone);
        } catch (ex) {
            console.warn("Failed to update user profile with current timezone", ex);
        }
    };

    public componentWillUnmount(): void {
        document.removeEventListener("keydown", this.onNativeKeyDown, false);
        // haven apps-framework patch
        uninstallJKMenuNavigation();
        this.stopPostRelationMemory?.();
        this.stopDmInviteRecording?.();
        this.context.legacyCallHandler.removeListener(LegacyCallHandlerEvent.CallState, this.onCallState);
        this._matrixClient.removeListener(ClientEvent.AccountData, this.onAccountData);
        this._matrixClient.removeListener(ClientEvent.Sync, this.onSync);
        this._matrixClient.removeListener(RoomStateEvent.Events, this.onRoomStateEvents);
        OwnProfileStore.instance.off(UPDATE_EVENT, this.refreshBackgroundImage);
        SettingsStore.unwatchSetting(this.layoutWatcherRef);
        SettingsStore.unwatchSetting(this.compactLayoutWatcherRef);
        SettingsStore.unwatchSetting(this.reactionPillSizeWatcherRef);
        SettingsStore.unwatchSetting(this.backgroundImageWatcherRef);
        this.timezoneProfileUpdateRef?.forEach((s) => SettingsStore.unwatchSetting(s));
        this.disposeResizerViewModel();
        this.resizer?.detach();
    }

    private loadResizer(): void {
        this.resizer?.detach();
        this.resizer = this.createResizer();
        this.resizer.attach();
        this.loadResizerPreferences();
    }

    private onCallState = (): void => {
        const activeCalls = this.context.legacyCallHandler.getAllActiveCalls();
        if (activeCalls === this.state.activeCalls) return;
        this.setState({ activeCalls });
    };

    private refreshBackgroundImage = async (): Promise<void> => {
        let backgroundImage = SettingsStore.getValue("RoomList.backgroundImage");
        if (backgroundImage) {
            // convert to http before going much further
            backgroundImage = mediaFromMxc(backgroundImage).srcHttp;
        } else {
            backgroundImage = OwnProfileStore.instance.getHttpAvatarUrl();
        }
        this.setState({ backgroundImage: backgroundImage ?? undefined });
    };

    public canResetTimelineInRoom = (roomId: string): boolean => {
        if (!this._roomView.current) {
            return true;
        }
        return this._roomView.current.canResetTimeline();
    };

    private createResizer(): Resizer<ICollapseConfig, CollapseItem> {
        let panelSize: number | null;
        let panelCollapsed: boolean;
        const useNewRoomList = !LEGACY_ROOM_LIST_AVAILABLE || !SettingsStore.getValue("Haven.useOldRoomList");
        // TODO decrease this once Spaces launches as it'll no longer need to include the 56px Community Panel
        const toggleSize = useNewRoomList ? NEW_ROOM_LIST_MIN_WIDTH : 206 - 50;

        const collapseConfig: ICollapseConfig = {
            toggleSize,
            onCollapsed: (collapsed) => {
                if (useNewRoomList) {
                    // The new room list does not support collapsing.
                    return;
                }
                panelCollapsed = collapsed;
                // Dispatched synchronously (2nd arg): the default async dispatch (setTimeout 0)
                // opens a race where a new drag's CollapseDistributor can read a stale, not-yet-
                // updated "mx_LeftPanel_minimized" DOM class from a still-pending previous
                // dispatch. Since the distributor only re-dispatches on a *detected* collapsed/
                // expanded transition, that stale read means a later drag can silently believe
                // it's already in the correct state and never dispatch "show_left_panel" again -
                // leaving the panel visibly stuck collapsed (the CSS's !important collapsed width
                // never gets lifted) even though its own inline resize width keeps updating
                // correctly underneath. Synchronous dispatch closes that window entirely; this is
                // safe here since resize() runs from a raw mousemove listener, never from inside
                // another dispatch.
                if (collapsed) {
                    dis.dispatch({ action: "hide_left_panel" }, true);
                    window.localStorage.setItem("mx_lhs_size", "0");
                } else {
                    dis.dispatch({ action: "show_left_panel" }, true);
                }
            },
            onResized: (size) => {
                panelSize = size;
                this.context.resizeNotifier.notifyLeftHandleResized();
            },
            onResizeStart: () => {
                this.context.resizeNotifier.startResizing();
            },
            onResizeStop: () => {
                // Always save the lhs size for the new room list.
                if (useNewRoomList || !panelCollapsed) window.localStorage.setItem("mx_lhs_size", "" + panelSize);
                this.context.resizeNotifier.stopResizing();
            },
            isItemCollapsed: (domNode) => {
                // New rooms list does not support collapsing.
                return !useNewRoomList && domNode.classList.contains("mx_LeftPanel_minimized");
            },
            handler: this.resizeHandler.current ?? undefined,
        };
        const resizer = new Resizer(this._resizeContainer.current, CollapseDistributor, collapseConfig);
        resizer.setClassNames({
            handle: "mx_ResizeHandle",
            vertical: "mx_ResizeHandle--vertical",
            reverse: "mx_ResizeHandle_reverse",
        });
        return resizer;
    }

    private loadResizerPreferences(): void {
        const useNewRoomList = !LEGACY_ROOM_LIST_AVAILABLE || !SettingsStore.getValue("Haven.useOldRoomList");
        let lhsSize = parseInt(window.localStorage.getItem("mx_lhs_size")!, 10);
        // If the user has not set a size, or for the new room list if the size is less than the minimum width,
        // set a default size.
        if (isNaN(lhsSize) || (useNewRoomList && lhsSize < NEW_ROOM_LIST_MIN_WIDTH)) {
            lhsSize = 350;
        }
        this.resizer?.forHandleWithId("lp-resizer")?.resize(lhsSize);
    }

    private onAccountData = (event: MatrixEvent): void => {
        if (event.getType() === "m.ignored_user_list") {
            dis.dispatch({ action: "ignore_state_changed" });
        }
        void monitorSyncedPushRules(event, this._matrixClient);
    };

    private onCompactLayoutChanged = (): void => {
        this.setState({
            useCompactLayout: SettingsStore.getValue("useCompactLayout"),
        });
    };

    private onReactionPillSizeChanged = (): void => {
        this.setState({
            reactionPillSizeNormal: SettingsStore.getValue("Haven.reactionPillSize") === ReactionPillSize.Normal,
        });
    };

    private onSync = (syncState: SyncState | null, oldSyncState: SyncState | null, data?: SyncStateData): void => {
        const oldErrCode = (this.state.syncErrorData?.error as MatrixError)?.errcode;
        const newErrCode = (data?.error as MatrixError)?.errcode;
        if (syncState === oldSyncState && oldErrCode === newErrCode) return;

        const syncErrorData = syncState === SyncState.Error ? data : undefined;
        this.setState({
            syncErrorData,
        });

        if (oldSyncState === SyncState.Prepared && syncState === SyncState.Syncing) {
            void this.updateServerNoticeEvents();
        } else {
            this.calculateServerLimitToast(syncErrorData, this.state.usageLimitEventContent);
        }
    };

    private onRoomStateEvents = (ev: MatrixEvent): void => {
        const serverNoticeList = this.context.roomListStore.getServerNoticeRooms();
        if (serverNoticeList.some((r) => r.roomId === ev.getRoomId())) {
            void this.updateServerNoticeEvents();
        }
    };

    private onUsageLimitDismissed = (): void => {
        this.setState({
            usageLimitDismissed: true,
        });
    };

    private calculateServerLimitToast(syncError: IState["syncErrorData"], usageLimitEventContent?: IUsageLimit): void {
        const error = (syncError?.error as MatrixError)?.errcode === "M_RESOURCE_LIMIT_EXCEEDED";
        if (error) {
            usageLimitEventContent = (syncError?.error as MatrixError)?.data as IUsageLimit;
        }

        // usageLimitDismissed is true when the user has explicitly hidden the toast
        // and it will be reset to false if a *new* usage alert comes in.
        if (usageLimitEventContent && !this.state.usageLimitDismissed) {
            showServerLimitToast(
                usageLimitEventContent.limit_type,
                this.onUsageLimitDismissed,
                usageLimitEventContent.admin_contact,
                error,
            );
        } else {
            hideServerLimitToast();
        }
    }

    private updateServerNoticeEvents = async (): Promise<void> => {
        const serverNoticeList = this.context.roomListStore.getServerNoticeRooms();
        if (!serverNoticeList.length) return;

        const events: MatrixEvent[] = [];
        let pinnedEventTs = 0;
        for (const room of serverNoticeList) {
            const pinStateEvent = room.currentState.getStateEvents("m.room.pinned_events", "");

            if (!pinStateEvent || !pinStateEvent.getContent().pinned) continue;
            pinnedEventTs = pinStateEvent.getTs();

            const pinnedEventIds = pinStateEvent.getContent().pinned.slice(0, MAX_PINNED_NOTICES_PER_ROOM);
            for (const eventId of pinnedEventIds) {
                const timeline = await this._matrixClient.getEventTimeline(room.getUnfilteredTimelineSet(), eventId);
                const event = timeline?.getEvents().find((ev) => ev.getId() === eventId);
                if (event) events.push(event);
            }
        }

        if (pinnedEventTs && this.state.usageLimitEventTs && this.state.usageLimitEventTs > pinnedEventTs) {
            // We've processed a newer event than this one, so ignore it.
            return;
        }

        const usageLimitEvent = events.find((e) => {
            return (
                e &&
                e.getType() === "m.room.message" &&
                e.getContent()["server_notice_type"] === "m.server_notice.usage_limit_reached"
            );
        });
        const usageLimitEventContent = usageLimitEvent?.getContent<IUsageLimit>();
        this.calculateServerLimitToast(this.state.syncErrorData, usageLimitEventContent);
        this.setState({
            usageLimitEventContent,
            usageLimitEventTs: pinnedEventTs,
            // This is a fresh toast, we can show toasts again
            usageLimitDismissed: false,
        });
    };

    private onPaste = (ev: ClipboardEvent): void => {
        const element = ev.target as HTMLElement;
        const inputableElement = getInputableElement(element);
        if (inputableElement === document.activeElement) return; // nothing to do

        if (inputableElement?.focus) {
            inputableElement.focus();
        } else {
            const inThread = !!document.activeElement?.closest(".mx_ThreadView");
            // refocusing during a paste event will make the paste end up in the newly focused element,
            // so dispatch synchronously before paste happens
            dis.dispatch(
                {
                    action: Action.FocusSendMessageComposer,
                    context: inThread ? TimelineRenderingType.Thread : TimelineRenderingType.Room,
                },
                true,
            );
        }
    };

    /*
    SOME HACKERY BELOW:
    React optimizes event handlers, by always attaching only 1 handler to the document for a given type.
    It then internally determines the order in which React event handlers should be called,
    emulating the capture and bubbling phases the DOM also has.

    But, as the native handler for React is always attached on the document,
    it will always run last for bubbling (first for capturing) handlers,
    and thus React basically has its own event phases, and will always run
    after (before for capturing) any native other event handlers (as they tend to be attached last).

    So ideally one wouldn't mix React and native event handlers to have bubbling working as expected,
    but we do need a native event handler here on the document,
    to get keydown events when there is no focused element (target=body).

    We also do need bubbling here to give child components a chance to call `stopPropagation()`,
    for keydown events it can handle itself, and shouldn't be redirected to the composer.

    So we listen with React on this component to get any events on focused elements, and get bubbling working as expected.
    We also listen with a native listener on the document to get keydown events when no element is focused.
    Bubbling is irrelevant here as the target is the body element.
    */
    private onReactKeyDown = (ev: React.KeyboardEvent): void => {
        // events caught while bubbling up on the root element
        // of this component, so something must be focused.
        this.onKeyDown(ev);
    };

    private onNativeKeyDown = (ev: KeyboardEvent): void => {
        // only pass this if there is no focused element.
        // if there is, onKeyDown will be called by the
        // react keydown handler that respects the react bubbling order.
        if (ev.target === document.body) {
            this.onKeyDown(ev);
        }
    };

    private onKeyDown = (ev: React.KeyboardEvent | KeyboardEvent): void => {
        let handled = false;

        const roomAction = getKeyBindingsManager().getRoomAction(ev);
        switch (roomAction) {
            case KeyBindingAction.ScrollUp:
            case KeyBindingAction.ScrollDown:
            case KeyBindingAction.JumpToFirstMessage:
            case KeyBindingAction.JumpToLatestMessage:
                // pass the event down to the scroll panel
                this.onScrollKeyPressed(ev);
                handled = true;
                break;
            case KeyBindingAction.SearchInRoom:
                dis.fire(Action.FocusMessageSearch);
                handled = true;
                break;
        }
        if (handled) {
            ev.stopPropagation();
            ev.preventDefault();
            return;
        }

        const navAction = getKeyBindingsManager().getNavigationAction(ev);
        switch (navAction) {
            case KeyBindingAction.NextLandmark:
            case KeyBindingAction.PreviousLandmark:
                LandmarkNavigation.findAndFocusNextLandmark(
                    Landmark.MESSAGE_COMPOSER_OR_HOME,
                    navAction === KeyBindingAction.PreviousLandmark,
                );
                handled = true;
                break;
            case KeyBindingAction.FilterRooms:
                dis.fire(Action.OpenSpotlight);
                handled = true;
                break;
            case KeyBindingAction.ToggleUserMenu:
                dis.fire(Action.ToggleUserMenu);
                handled = true;
                break;
            case KeyBindingAction.ShowKeyboardSettings:
                dis.dispatch<OpenToTabPayload>({
                    action: Action.ViewUserSettings,
                    initialTabId: UserTab.Keyboard,
                });
                handled = true;
                break;
            case KeyBindingAction.GoToHome:
                // even if we cancel because there are modals open, we still
                // handled it: nothing else should happen.
                handled = true;
                if (Modal.hasDialogs()) {
                    return;
                }
                dis.dispatch({
                    action: Action.ViewHomePage,
                });
                break;
            case KeyBindingAction.ToggleSpacePanel:
                dis.fire(Action.ToggleSpacePanel);
                handled = true;
                break;
            case KeyBindingAction.ToggleRoomSidePanel:
                if (this.props.page_type === "room_view") {
                    this.context.rightPanelStore.togglePanel(null);
                    handled = true;
                }
                break;
            case KeyBindingAction.SelectPrevRoom:
                dis.dispatch<ViewRoomDeltaPayload>({
                    action: Action.ViewRoomDelta,
                    delta: -1,
                    unread: false,
                });
                handled = true;
                break;
            case KeyBindingAction.SelectNextRoom:
                dis.dispatch<ViewRoomDeltaPayload>({
                    action: Action.ViewRoomDelta,
                    delta: 1,
                    unread: false,
                });
                handled = true;
                break;
            case KeyBindingAction.SelectPrevUnreadRoom:
                dis.dispatch<ViewRoomDeltaPayload>({
                    action: Action.ViewRoomDelta,
                    delta: -1,
                    unread: true,
                });
                break;
            case KeyBindingAction.SelectNextUnreadRoom:
                dis.dispatch<ViewRoomDeltaPayload>({
                    action: Action.ViewRoomDelta,
                    delta: 1,
                    unread: true,
                });
                break;
            case KeyBindingAction.PreviousVisitedRoomOrSpace:
                PlatformPeg.get()?.navigateForwardBack(true);
                handled = true;
                break;
            case KeyBindingAction.NextVisitedRoomOrSpace:
                PlatformPeg.get()?.navigateForwardBack(false);
                handled = true;
                break;
        }

        // Handle labs actions here, as they apply within the same scope
        if (!handled) {
            const labsAction = getKeyBindingsManager().getLabsAction(ev);
            switch (labsAction) {
                case KeyBindingAction.ToggleHiddenEventVisibility: {
                    const hiddenEventVisibility = SettingsStore.getValueAt(
                        SettingLevel.DEVICE,
                        "showHiddenEventsInTimeline",
                        undefined,
                        false,
                    );
                    void SettingsStore.setValue(
                        "showHiddenEventsInTimeline",
                        null,
                        SettingLevel.DEVICE,
                        !hiddenEventVisibility,
                    );
                    handled = true;
                    break;
                }
            }
        }

        if (
            !handled &&
            PlatformPeg.get()?.overrideBrowserShortcuts() &&
            ev.code.startsWith("Digit") &&
            ev.code !== "Digit0" && // this is the shortcut for reset zoom, don't override it
            isOnlyCtrlOrCmdKeyEvent(ev)
        ) {
            dis.dispatch<SwitchSpacePayload>({
                action: Action.SwitchSpace,
                num: parseInt(ev.code.slice(5), 10), // Cut off the first 5 characters - "Digit"
            });
            handled = true;
        }

        if (handled) {
            ev.stopPropagation();
            ev.preventDefault();
            return;
        }

        const isModifier = ev.key === Key.ALT || ev.key === Key.CONTROL || ev.key === Key.META || ev.key === Key.SHIFT;
        if (!isModifier && !ev.ctrlKey && !ev.metaKey) {
            // The above condition is crafted to _allow_ characters with Shift
            // already pressed (but not the Shift key down itself).
            const isClickShortcut = ev.target !== document.body && (ev.key === Key.SPACE || ev.key === Key.ENTER);

            // We explicitly allow alt to be held due to it being a common accent modifier.
            // XXX: Forwarding Dead keys in this way does not work as intended but better to at least
            // move focus to the composer so the user can re-type the dead key correctly.
            const isPrintable = ev.key.length === 1 || ev.key === "Dead";

            // If the user is entering a printable character outside of an input field
            // redirect it to the composer for them.
            if (!isClickShortcut && isPrintable && !getInputableElement(ev.target as HTMLElement)) {
                const inThread = !!document.activeElement?.closest(".mx_ThreadView");
                // synchronous dispatch so we focus before key generates input
                dis.dispatch(
                    {
                        action: Action.FocusSendMessageComposer,
                        context: inThread ? TimelineRenderingType.Thread : TimelineRenderingType.Room,
                    },
                    true,
                );
                ev.stopPropagation();
                // we should *not* preventDefault() here as that would prevent typing in the now-focused composer
            }
        }
    };

    /**
     * dispatch a page-up/page-down/etc to the appropriate component
     * @param {Object} ev The key event
     */
    private onScrollKeyPressed = (ev: React.KeyboardEvent | KeyboardEvent): void => {
        this._roomView.current?.handleScrollKey(ev);
    };

    public render(): React.ReactNode {
        let pageElement;

        const moduleRenderer = this.props.page_type
            ? ModuleApi.instance.navigation.locationRenderers.get(this.props.page_type)
            : undefined;

        switch (this.props.page_type) {
            case PageTypes.RoomView:
                pageElement = (
                    <RoomView
                        ref={this._roomView}
                        onRegistered={this.props.onRegistered}
                        threepidInvite={this.props.threepidInvite}
                        oobData={this.props.roomOobData}
                        key={this.props.currentRoomId || "roomview"}
                        justCreatedOpts={this.props.roomJustCreatedOpts}
                        forceTimeline={this.props.forceTimeline}
                    />
                );
                break;

            case PageTypes.HomePage:
                pageElement = <HomePage justRegistered={this.props.justRegistered} />;
                break;

            case PageTypes.UserView:
                if (!!this.props.currentUserId) {
                    pageElement = (
                        <UserView userId={this.props.currentUserId} resizeNotifier={this.context.resizeNotifier} />
                    );
                }
                break;
            default: {
                // haven apps-framework patch: page_type may be a registered app's homeAction
                const app = this.props.page_type ? getAppByHomeAction(this.props.page_type) : undefined;
                if (app) {
                    pageElement = (
                        <Suspense fallback={null}>
                            <app.Component />
                        </Suspense>
                    );
                } else if (moduleRenderer) {
                    // Since the view will be removed, remove the vm as well
                    this.disposeResizerViewModel();
                    pageElement = moduleRenderer();
                } else {
                    console.warn(`Couldn't render page type "${this.props.page_type}"`);
                }
            }
        }

        const useNewRoomList = !LEGACY_ROOM_LIST_AVAILABLE || !SettingsStore.getValue("Haven.useOldRoomList");

        const wrapperClasses = classNames({
            mx_MatrixChat_wrapper: true,
            mx_MatrixChat_useCompactLayout: this.state.useCompactLayout,
            mx_MatrixChat_reactionPillSizeNormal: this.state.reactionPillSizeNormal,
        });
        const bodyClasses = classNames({
            "mx_MatrixChat": true,
            "mx_MatrixChat--with-avatar": this.state.backgroundImage,
        });

        const leftPanelWrapperClasses = classNames({
            mx_LeftPanel_wrapper: true,
            mx_LeftPanel_newRoomList: useNewRoomList,
        });

        const audioFeedArraysForCalls = this.state.activeCalls.map((call) => {
            return <AudioFeedArrayForLegacyCall call={call} key={call.callId} />;
        });

        const shouldUseMinimizedUI = !useNewRoomList && this.props.collapseLhs;

        // haven apps-framework patch: must be declared before leftPanel so it can suppress LeftPanel
        // while an app is open — keeping SpacePanel mounted prevents react-beautiful-dnd context crashes.
        const isAppMode = !!(this.props.page_type && getAppByHomeAction(this.props.page_type));

        const leftPanel = (
            <div className="mx_LeftPanel_outerWrapper">
                <LeftPanelLiveShareWarning isMinimized={shouldUseMinimizedUI || false} />
                <div className={leftPanelWrapperClasses}>
                    {/* haven apps-framework patch: BackdropPanel is the room list's own blurred-avatar
                        ambient background. Renders regardless of isAppMode (unlike LeftPanel below,
                        which does hide for an open app) so it stays visible behind Social's own
                        sidebar too, and regardless of useNewRoomList - both room lists get it. The
                        SpacePanel pairing just below stays old-list-only since the new list mounts
                        SpacePanel separately (see the two other call sites below) - rendering it here
                        too would double-mount it. */}
                    {!useNewRoomList && (
                        <div className="mx_SpacePanel_backdropClip">
                            <BackdropPanel blurMultiplier={0.5} backgroundImage={this.state.backgroundImage} />
                        </div>
                    )}
                    {!useNewRoomList && <SpacePanel userMenuPortalTarget={this.state.userMenuPortalTarget} />}
                    <div className="mx_LeftPanel_backdropClip">
                        <BackdropPanel blurMultiplier={0.5} backgroundImage={this.state.backgroundImage} />
                    </div>
                    {/* haven apps-framework patch: hide the room list while an app is open so SpacePanel stays mounted */}
                    {!moduleRenderer && !isAppMode && (
                        <div
                            className="mx_LeftPanel_wrapper--user"
                            ref={this._resizeContainer}
                            data-collapsed={shouldUseMinimizedUI ? true : undefined}
                        >
                            <LeftPanel
                                isMinimized={shouldUseMinimizedUI || false}
                                resizeNotifier={this.context.resizeNotifier}
                                userMenuPortalRef={this.setUserMenuPortalTarget}
                            />
                        </div>
                    )}
                </div>
            </div>
        );

        const roomView = <div className="mx_RoomView_wrapper">{pageElement}</div>;

        let content: React.ReactNode;
        const resizerViewModel = useNewRoomList && !moduleRenderer ? this.getResizerViewModel() : undefined;
        if (useNewRoomList && resizerViewModel && !moduleRenderer) {
            // Resizable layout with a draggable separator. The SpacePanel lives inside GroupView
            // (leftPanel omits it).
            content = (
                <GroupView vm={resizerViewModel}>
                    {/* haven apps-framework patch: BackdropPanel behind the spaces bar - see the
                        matching pairing in leftPanel above for why this needs its own wrapper div
                        (GroupView isn't a positioned ancestor sized to just this column). */}
                    <div className="mx_SpacePanel_backdropWrapper">
                        <div className="mx_SpacePanel_backdropClip">
                            <BackdropPanel blurMultiplier={0.5} backgroundImage={this.state.backgroundImage} />
                        </div>
                        <SpacePanel userMenuPortalTarget={this.state.userMenuPortalTarget} />
                    </div>
                    {isAppMode ? (
                        // haven apps-framework patch: the app fills the space normally used by room
                        // list + room view. This branch skips leftPanel entirely, so unlike the room
                        // list, apps get no ambient backdrop for free here - each app that wants one
                        // (e.g. Social) renders its own BackdropPanel internally, scoped to its own
                        // sidebar, since only the app itself knows its own sidebar's layout/width.
                        pageElement
                    ) : (
                        <>
                            <LeftResizablePanelView
                                vm={resizerViewModel}
                                className="mx_LeftPanel_panel"
                                minSize="200px"
                                maxSize="370px"
                                defaultSize="370px"
                            >
                                {leftPanel}
                            </LeftResizablePanelView>
                            <SeparatorView className="mx_Separator" vm={resizerViewModel} />
                            {/* Haven: react-resizable-panels' own Panel hardcodes overflow: "auto"
                                as an inline style (only a `style` prop, spread after its own
                                defaults, can override it - a CSS rule can't beat an inline style).
                                Content here already scrolls itself where it needs to (e.g.
                                RoomView's own ScrollPanel, SpaceRoomView_landing's own
                                overflow-y), so this being independently scrollable too just adds
                                a second, redundant scroll ancestor - which is exactly what
                                react-beautiful-dnd's own "unsupported nested scroll container"
                                limitation breaks: with two scroll parents in the chain, its drop
                                target/index math can come out wrong, which is what silently broke
                                SpaceHierarchy's own room drag-to-reorder even after its purely
                                visual position bug (a separate contain:strict issue) was fixed. */}
                            <Panel className="mx_LeftPanel_panel" style={{ overflow: "hidden" }}>
                                {roomView}
                            </Panel>
                        </>
                    )}
                </GroupView>
            );
        } else {
            // Fallback layout: the old room list, or a module's full-screen view (e.g. multiroom) which
            // must not use the resizable layout above. SpacePanel is guarded on useNewRoomList to avoid a
            // duplicate (the old room list already renders one inside leftPanel); the legacy ResizeHandle is
            // dropped for module views, which manage their own layout.
            //
            // haven apps-framework patch: for old room list, leftPanel is always rendered so SpacePanel
            // stays mounted (react-beautiful-dnd crashes if its DragDropContext is unmounted mid-dispatch).
            // leftPanel already hides the LeftPanel room-list child when isAppMode is true.
            content = (
                <>
                    {useNewRoomList && (
                        <div className="mx_SpacePanel_backdropWrapper">
                            <div className="mx_SpacePanel_backdropClip">
                                <BackdropPanel blurMultiplier={0.5} backgroundImage={this.state.backgroundImage} />
                            </div>
                            <SpacePanel userMenuPortalTarget={this.state.userMenuPortalTarget} />
                        </div>
                    )}
                    {/* haven apps-framework patch: always render leftPanel for old room list */}
                    {!useNewRoomList && leftPanel}
                    {isAppMode ? (
                        // haven apps-framework patch: the app fills the space alongside the
                        // SpacePanel column. leftPanel's own BackdropPanel above shrinks down to
                        // just SpacePanel's own width once isAppMode hides the room list, so it
                        // never reaches this sibling - each app that wants an ambient backdrop
                        // behind its own sidebar (e.g. Social) renders one internally instead, since
                        // only the app itself knows its own sidebar's layout/width.
                        pageElement
                    ) : (
                        <>
                            {/* For module / new-room-list fallback, leftPanel goes here */}
                            {useNewRoomList && leftPanel}
                            {!moduleRenderer && <ResizeHandle passRef={this.resizeHandler} id="lp-resizer" />}
                            {roomView}
                        </>
                    )}
                </>
            );
        }

        return (
            <MatrixClientContextProvider client={this._matrixClient}>
                <div
                    onPaste={this.onPaste}
                    onKeyDown={this.onReactKeyDown}
                    className={wrapperClasses}
                    aria-hidden={this.props.hideToSRUsers}
                >
                    <ToastContainer hideToSRUsers={this.props.hideToSRUsers} />
                    <div className={bodyClasses}>
                        {/* haven apps-framework patch */}
                        <UserMenuPortalContext.Provider value={this.setUserMenuPortalTarget}>
                            {content}
                        </UserMenuPortalContext.Provider>
                    </div>
                </div>
                <PipContainer />
                {/* haven patch: a video in picture-in-picture, which plays on across rooms and apps */}
                <MediaPipView />
                {/* haven patch: an app popped out into its own window */}
                <AppPopoutHost />
                <NonUrgentToastContainer />
                {audioFeedArraysForCalls}
            </MatrixClientContextProvider>
        );
    }
}

export default LoggedInView;
