/*
Copyright 2026 Element Creations Ltd.
Copyright 2024 New Vector Ltd.
Copyright 2021, 2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, {
    type ComponentProps,
    type Dispatch,
    type ReactNode,
    type RefCallback,
    type SetStateAction,
    type JSX,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    useContext,
} from "react";
import { createPortal } from "react-dom";
import { DragDropContext, Draggable, Droppable, type DroppableProvidedProps } from "react-beautiful-dnd";
import classNames from "classnames";
import { type Room } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import {
    HomeSolidIcon,
    FavouriteSolidIcon,
    UserProfileSolidIcon,
    RoomIcon,
    VideoCallSolidIcon,
    PublicIcon,
    PlusIcon,
    ChevronRightIcon,
    SettingsSolidIcon,
} from "@vector-im/compound-design-tokens/assets/web/icons";
import { useCreateAutoDisposedViewModel, UserMenu } from "@element-hq/web-shared-components";

import { _t } from "../../../languageHandler";
import { useContextMenu } from "../../structures/ContextMenu";
import SpaceCreateMenu from "./SpaceCreateMenu";
import { SpaceButton, SpaceItem } from "./SpaceTreeLevel";
import { useEventEmitter, useEventEmitterState } from "../../../hooks/useEventEmitter";
import {
    getMetaSpaceName,
    isMetaSpace,
    MetaSpace,
    type SpaceKey,
    UPDATE_HOME_BEHAVIOUR,
    UPDATE_INVITED_SPACES,
    UPDATE_SELECTED_SPACE,
    UPDATE_TOP_LEVEL_SPACES,
} from "../../../stores/spaces";
import { RovingTabIndexProvider } from "../../../accessibility/RovingTabIndex";
import { UPDATE_STATUS_INDICATOR } from "../../../stores/notifications/RoomNotificationStateStore";
import type SpaceContextMenu from "../context_menus/SpaceContextMenu";
import IconizedContextMenu, {
    IconizedContextMenuCheckbox,
    IconizedContextMenuOption,
    IconizedContextMenuOptionList,
} from "../context_menus/IconizedContextMenu";
import { UserTab } from "../dialogs/UserTab";
import SettingsStore from "../../../settings/SettingsStore";
import { SettingLevel } from "../../../settings/SettingLevel";
import UIStore from "../../../stores/UIStore";
import QuickSettingsButton from "./QuickSettingsButton";
import { useSettingValue } from "../../../hooks/useSettings";
import IndicatorScrollbar from "../../structures/IndicatorScrollbar";
import { useDispatcher } from "../../../hooks/useDispatcher";
import defaultDispatcher from "../../../dispatcher/dispatcher";
import { type ActionPayload } from "../../../dispatcher/payloads";
import { Action } from "../../../dispatcher/actions";
import { type ViewRoomPayload } from "../../../dispatcher/payloads/ViewRoomPayload";
import { type NotificationState } from "../../../stores/notifications/NotificationState";
import { KeyBindingAction } from "../../../accessibility/KeyboardShortcuts";
import { getKeyBindingsManager } from "../../../KeyBindingsManager";
import { shouldShowComponent } from "../../../customisations/helpers/UIComponents";
import { UIComponent } from "../../../settings/UIFeature";
import { ThreadsActivityCentre } from "./threads-activity-centre/";
import AccessibleButton from "../elements/AccessibleButton";
import { Landmark, LandmarkNavigation } from "../../../accessibility/LandmarkNavigation";
import { useMatrixClientContext } from "../../../contexts/MatrixClientContext.tsx";
// haven apps-framework patch
import { SpacePanelAppButtons } from "../../../../../../../src/apps/framework/components/SpacePanelAppButtons";
import { AppsButton } from "../../../../../../../src/apps/framework/components/AppsButton";
import { useActiveAppId } from "../../../../../../../src/apps/framework/hooks/useActiveAppId";
import { KeyboardShortcut } from "../settings/KeyboardShortcut";
import { ModuleApi } from "../../../modules/Api.ts";
import { useModuleSpacePanelItems } from "../../../modules/ExtrasApi.ts";
import { LEGACY_ROOM_LIST_AVAILABLE } from "legacy-room-list";
import { UserMenuViewModel } from "../../../viewmodels/menus/UserMenuViewModel.ts";
import { SDKContext } from "../../../contexts/SDKContext.ts";
import { OwnProfileStore } from "../../../stores/OwnProfileStore.ts";
import { type SDKContextClass } from "../../../contexts/SDKContextClass.ts";

const useSpaces = (): [Room[], MetaSpace[], Room[], SpaceKey] => {
    const sdkContext = useContext(SDKContext);
    const invites = useEventEmitterState<Room[]>(sdkContext.spaceStore, UPDATE_INVITED_SPACES, () => {
        return sdkContext.spaceStore.invitedSpaces;
    });
    const [metaSpaces, actualSpaces] = useEventEmitterState<[MetaSpace[], Room[]]>(
        sdkContext.spaceStore,
        UPDATE_TOP_LEVEL_SPACES,
        () => [sdkContext.spaceStore.enabledMetaSpaces, sdkContext.spaceStore.spacePanelSpaces],
    );
    const activeSpace = useEventEmitterState<SpaceKey>(sdkContext.spaceStore, UPDATE_SELECTED_SPACE, () => {
        return sdkContext.spaceStore.activeSpace;
    });
    return [invites, metaSpaces, actualSpaces, activeSpace];
};

/** Haven: every meta space's menu ends with this, opening Settings > Sidebar where they're chosen. */
const SidebarSettingsOption: React.FC<{ onFinished: () => void }> = ({ onFinished }) => (
    <IconizedContextMenuOption
        icon={<SettingsSolidIcon />}
        label={_t("space|context_menu|sidebar_settings")}
        onClick={() => {
            onFinished();
            defaultDispatcher.dispatch({ action: Action.ViewUserSettings, initialTabId: UserTab.Sidebar });
        }}
    />
);

/** Haven: the menu of a meta space with no options of its own, like Home's has. */
const metaSpaceContextMenu = (spaceKey: MetaSpace): React.FC<ComponentProps<typeof SpaceContextMenu>> => {
    const MetaSpaceContextMenu: React.FC<ComponentProps<typeof SpaceContextMenu>> = ({
        onFinished,
        hideHeader,
        ...props
    }) => (
        <IconizedContextMenu {...props} onFinished={onFinished} className="mx_SpacePanel_contextMenu" compact>
            {!hideHeader && <div className="mx_SpacePanel_contextMenu_header">{getMetaSpaceName(spaceKey)}</div>}
            <IconizedContextMenuOptionList first>
                <SidebarSettingsOption onFinished={onFinished} />
            </IconizedContextMenuOptionList>
        </IconizedContextMenu>
    );
    return MetaSpaceContextMenu;
};
const FavouritesContextMenu = metaSpaceContextMenu(MetaSpace.Favourites);
const PeopleContextMenu = metaSpaceContextMenu(MetaSpace.People);
const OrphansContextMenu = metaSpaceContextMenu(MetaSpace.Orphans);
const VideoRoomsContextMenu = metaSpaceContextMenu(MetaSpace.VideoRooms);
const SocialContextMenu = metaSpaceContextMenu(MetaSpace.Social);

export const HomeButtonContextMenu: React.FC<ComponentProps<typeof SpaceContextMenu>> = ({
    onFinished,
    hideHeader,
    ...props
}) => {
    const allRoomsInHome = useSettingValue("Spaces.allRoomsInHome");

    return (
        <IconizedContextMenu {...props} onFinished={onFinished} className="mx_SpacePanel_contextMenu" compact>
            {!hideHeader && <div className="mx_SpacePanel_contextMenu_header">{_t("common|home")}</div>}
            <IconizedContextMenuOptionList first>
                <IconizedContextMenuCheckbox
                    label={_t("settings|sidebar|metaspaces_home_all_rooms")}
                    active={allRoomsInHome}
                    onClick={() => {
                        onFinished();
                        void SettingsStore.setValue(
                            "Spaces.allRoomsInHome",
                            null,
                            SettingLevel.ACCOUNT,
                            !allRoomsInHome,
                        );
                    }}
                />
                <SidebarSettingsOption onFinished={onFinished} />
            </IconizedContextMenuOptionList>
        </IconizedContextMenu>
    );
};

interface IMetaSpaceButtonProps extends ComponentProps<typeof SpaceButton> {
    selected: boolean;
    isPanelCollapsed: boolean;
    icon: JSX.Element;
}

type MetaSpaceButtonProps = Pick<IMetaSpaceButtonProps, "selected" | "isPanelCollapsed">;

const MetaSpaceButton: React.FC<IMetaSpaceButtonProps> = ({ selected, isPanelCollapsed, size = "32px", ...props }) => {
    return (
        <li
            className={classNames("mx_SpaceItem", {
                collapsed: isPanelCollapsed,
            })}
            role="treeitem"
            aria-selected={selected}
        >
            <SpaceButton {...props} selected={selected} isNarrow={isPanelCollapsed} size={size} />
        </li>
    );
};

const getHomeNotificationState = (sdkContext: SDKContextClass): NotificationState => {
    return sdkContext.spaceStore.allRoomsInHome
        ? sdkContext.roomNotificationStateStore.globalState
        : sdkContext.spaceStore.getNotificationState(MetaSpace.Home);
};

const HomeButton: React.FC<MetaSpaceButtonProps> = ({ selected, isPanelCollapsed }) => {
    const sdkContext = useContext(SDKContext);
    const allRoomsInHome = useEventEmitterState(sdkContext.spaceStore, UPDATE_HOME_BEHAVIOUR, () => {
        return sdkContext.spaceStore.allRoomsInHome;
    });
    const [notificationState, setNotificationState] = useState(getHomeNotificationState(sdkContext));
    const updateNotificationState = useCallback(() => {
        setNotificationState(getHomeNotificationState(sdkContext));
    }, [sdkContext]);
    useEffect(updateNotificationState, [updateNotificationState, allRoomsInHome]);
    useEventEmitter(sdkContext.roomNotificationStateStore, UPDATE_STATUS_INDICATOR, updateNotificationState);

    return (
        <MetaSpaceButton
            spaceKey={MetaSpace.Home}
            selected={selected}
            isPanelCollapsed={isPanelCollapsed}
            label={getMetaSpaceName(MetaSpace.Home, allRoomsInHome)}
            notificationState={notificationState}
            ContextMenuComponent={HomeButtonContextMenu}
            contextMenuTooltip={_t("common|options")}
            size="32px"
            icon={<HomeSolidIcon />}
        />
    );
};

// Haven: kept alive for the old room list - see legacy-room-list/index.ts's own doc.
const FavouritesButton: React.FC<MetaSpaceButtonProps> = ({ selected, isPanelCollapsed }) => {
    const sdkContext = useContext(SDKContext);
    return (
        <MetaSpaceButton
            spaceKey={MetaSpace.Favourites}
            selected={selected}
            isPanelCollapsed={isPanelCollapsed}
            label={getMetaSpaceName(MetaSpace.Favourites)}
            notificationState={sdkContext.spaceStore.getNotificationState(MetaSpace.Favourites)}
            ContextMenuComponent={FavouritesContextMenu}
            contextMenuTooltip={_t("common|options")}
            size="32px"
            icon={<FavouriteSolidIcon />}
        />
    );
};

// Haven: kept alive for the old room list - see legacy-room-list/index.ts's own doc.
const PeopleButton: React.FC<MetaSpaceButtonProps> = ({ selected, isPanelCollapsed }) => {
    const sdkContext = useContext(SDKContext);
    return (
        <MetaSpaceButton
            spaceKey={MetaSpace.People}
            selected={selected}
            isPanelCollapsed={isPanelCollapsed}
            label={getMetaSpaceName(MetaSpace.People)}
            notificationState={sdkContext.spaceStore.getNotificationState(MetaSpace.People)}
            ContextMenuComponent={PeopleContextMenu}
            contextMenuTooltip={_t("common|options")}
            size="32px"
            icon={<UserProfileSolidIcon />}
        />
    );
};

const OrphansButton: React.FC<MetaSpaceButtonProps> = ({ selected, isPanelCollapsed }) => {
    const sdkContext = useContext(SDKContext);
    return (
        <MetaSpaceButton
            spaceKey={MetaSpace.Orphans}
            selected={selected}
            isPanelCollapsed={isPanelCollapsed}
            label={getMetaSpaceName(MetaSpace.Orphans)}
            notificationState={sdkContext.spaceStore.getNotificationState(MetaSpace.Orphans)}
            ContextMenuComponent={OrphansContextMenu}
            contextMenuTooltip={_t("common|options")}
            size="32px"
            icon={<RoomIcon />}
        />
    );
};

const VideoRoomsButton: React.FC<MetaSpaceButtonProps> = ({ selected, isPanelCollapsed }) => {
    const sdkContext = useContext(SDKContext);
    return (
        <MetaSpaceButton
            spaceKey={MetaSpace.VideoRooms}
            selected={selected}
            isPanelCollapsed={isPanelCollapsed}
            label={getMetaSpaceName(MetaSpace.VideoRooms)}
            notificationState={sdkContext.spaceStore.getNotificationState(MetaSpace.VideoRooms)}
            ContextMenuComponent={VideoRoomsContextMenu}
            contextMenuTooltip={_t("common|options")}
            size="32px"
            icon={<VideoCallSolidIcon />}
        />
    );
};

// Haven: the Social app's profile and group rooms - see SpaceStore's rebuildMetaSpaces.
const SocialButton: React.FC<MetaSpaceButtonProps> = ({ selected, isPanelCollapsed }) => {
    const sdkContext = useContext(SDKContext);
    return (
        <MetaSpaceButton
            spaceKey={MetaSpace.Social}
            selected={selected}
            isPanelCollapsed={isPanelCollapsed}
            label={getMetaSpaceName(MetaSpace.Social)}
            notificationState={sdkContext.spaceStore.getNotificationState(MetaSpace.Social)}
            ContextMenuComponent={SocialContextMenu}
            contextMenuTooltip={_t("common|options")}
            size="32px"
            icon={<PublicIcon />}
        />
    );
};

const CreateSpaceButton: React.FC<Pick<IInnerSpacePanelProps, "isPanelCollapsed" | "setPanelCollapsed">> = ({
    isPanelCollapsed,
    setPanelCollapsed,
}) => {
    const [menuDisplayed, handle, openMenu, closeMenu] = useContextMenu<HTMLDivElement>();

    useEffect(() => {
        if (!isPanelCollapsed && menuDisplayed) {
            closeMenu();
        }
    }, [isPanelCollapsed]); // eslint-disable-line react-hooks/exhaustive-deps

    let contextMenu: JSX.Element | undefined;
    if (menuDisplayed) {
        contextMenu = <SpaceCreateMenu onFinished={closeMenu} />;
    }

    const onNewClick = menuDisplayed
        ? closeMenu
        : () => {
              if (!isPanelCollapsed) setPanelCollapsed(true);
              openMenu();
          };

    return (
        <li
            className={classNames("mx_SpaceItem mx_SpaceItem_new", {
                collapsed: isPanelCollapsed,
            })}
            role="treeitem"
            aria-selected={false}
        >
            <SpaceButton
                data-testid="create-space-button"
                className={classNames("mx_SpaceButton_new", {
                    mx_SpaceButton_newCancel: menuDisplayed,
                })}
                label={menuDisplayed ? _t("action|cancel") : _t("create_space|label")}
                onClick={onNewClick}
                isNarrow={isPanelCollapsed}
                innerRef={handle}
                size="32px"
                icon={<PlusIcon />}
            />

            {contextMenu}
        </li>
    );
};

const metaSpaceComponentMap: Record<MetaSpace, typeof HomeButton> = {
    [MetaSpace.Home]: HomeButton,
    [MetaSpace.Favourites]: FavouritesButton,
    [MetaSpace.People]: PeopleButton,
    [MetaSpace.Orphans]: OrphansButton,
    [MetaSpace.VideoRooms]: VideoRoomsButton,
    [MetaSpace.Social]: SocialButton,
};

interface IInnerSpacePanelProps extends DroppableProvidedProps {
    children?: ReactNode;
    isPanelCollapsed: boolean;
    setPanelCollapsed: Dispatch<SetStateAction<boolean>>;
    isDraggingOver: boolean;
    innerRef: RefCallback<HTMLElement>;
}

// Optimisation based on https://github.com/atlassian/react-beautiful-dnd/blob/master/docs/api/droppable.md#recommended-droppable--performance-optimisation
const InnerSpacePanel = React.memo<IInnerSpacePanelProps>(
    ({ children, isPanelCollapsed, setPanelCollapsed, isDraggingOver, innerRef, ...props }) => {
        const sdkContext = useContext(SDKContext);
        const [invites, metaSpaces, actualSpaces, activeSpace] = useSpaces();

        // haven apps-framework patch: track whether an app is open so we can deselect both the
        // meta-space buttons (below) and real (room-backed) Spaces (activeSpaces, consumed by the
        // invites/actualSpaces SpaceItems further down) — without this, a Space clicked before
        // opening/reopening an app keeps its mx_SpaceButton_active highlight forever, since
        // SpaceStore.activeSpace itself is only ever updated by clicking a Space, never cleared by
        // clicking an app icon.
        const client = useMatrixClientContext();
        const activeAppId = useActiveAppId();
        const isAppMode = activeAppId !== null;
        const activeSpaces = isAppMode ? [] : activeSpace ? [activeSpace] : [];

        const moduleSpaceItems = useModuleSpacePanelItems(ModuleApi.instance.extras);

        const metaSpacesSection = metaSpaces
            .filter((key) => !(key === MetaSpace.VideoRooms && !SettingsStore.getValue("feature_video_rooms")))
            .map((key) => {
                const Component = metaSpaceComponentMap[key];
                return <Component key={key} selected={activeSpace === key} isPanelCollapsed={isPanelCollapsed} />;
            });

        const deselectedMetaSpacesSection = isAppMode
            ? metaSpacesSection.map((el) => React.cloneElement(el, { selected: false }))
            : metaSpacesSection;

        // haven apps-framework patch: dispatch ViewHomePage on meta-space button clicks while an app
        // is open, so SpaceStore.setActiveSpace's early-return (same space already active) doesn't
        // leave us stuck. Excludes Haven app buttons (.haven_SpaceAppItem) and Create Space (.mx_SpaceItem_new).
        //
        // Special-cased below: if the clicked space/meta-space is the SAME one that was already
        // active before an app was opened, that early-return isn't just an obstacle to route
        // around - it also means the clicked button's own onClick (SpaceStore.setActiveSpace) is
        // about to no-op entirely, since opening an app never itself changes SpaceStore's own
        // activeSpace. That skips setActiveSpace's own "view last selected room in this space"
        // logic (see its own contextSwitch branch), which is why returning to e.g. Home from an
        // app always landed on the generic /#home page instead of whatever room was open there
        // before - reproduced directly here instead, since going through setActiveSpace itself
        // would just hit the same early-return again.
        //
        // Dispatched synchronously (third arg `true`): defaultDispatcher.dispatch() defaults to
        // deferring processing via setTimeout(0). Since this handler runs in the *capture* phase
        // (fires before the clicked space button's own bubble-phase onClick, which synchronously
        // calls SpaceStore.setActiveSpace), an async dispatch here would only resolve *after* that
        // onClick already ran and dispatched its own (also-async) navigation for the actually-clicked
        // space — so this ViewHomePage dispatch would land last and clobber it, leaving the panel
        // stuck on Home until a second click. Dispatching synchronously ensures we've fully exited
        // app mode before the space's own click handler executes, so it navigates correctly the
        // first time.
        const handleMetaSpaceClickCapture = isAppMode
            ? (e: React.MouseEvent) => {
                  const target = e.target as HTMLElement;
                  if (target.closest(".haven_SpaceAppItem, .mx_SpaceItem_new")) return;
                  if (!target.closest(".mx_SpaceItem")) return;

                  const clickedSpaceKey = target.closest("[data-space-key]")?.getAttribute("data-space-key") as
                      | SpaceKey
                      | undefined;

                  if (clickedSpaceKey && clickedSpaceKey === activeSpace) {
                      const roomId = sdkContext.spaceStore.getLastSelectedRoomIdForSpace(clickedSpaceKey);
                      const cliSpace = isMetaSpace(clickedSpaceKey) ? null : client.getRoom(clickedSpaceKey);
                      if (
                          roomId &&
                          cliSpace?.getMyMembership() !== KnownMembership.Invite &&
                          client.getRoom(roomId)?.getMyMembership() === KnownMembership.Join &&
                          sdkContext.spaceStore.isRoomInSpace(clickedSpaceKey, roomId)
                      ) {
                          defaultDispatcher.dispatch<ViewRoomPayload>(
                              {
                                  action: Action.ViewRoom,
                                  room_id: roomId,
                                  context_switch: true,
                                  metricsTrigger: "WebSpaceContextSwitch",
                              },
                              true,
                          );
                          return;
                      }
                  }

                  defaultDispatcher.dispatch({ action: Action.ViewHomePage }, true);
              }
            : undefined;

        return (
            <IndicatorScrollbar
                {...props}
                wrappedRef={innerRef}
                className="mx_SpaceTreeLevel"
                style={
                    isDraggingOver
                        ? {
                              pointerEvents: "none",
                          }
                        : undefined
                }
                as="ul"
                role="tree"
                aria-label={_t("common|spaces")}
                onClickCapture={handleMetaSpaceClickCapture}
            >
                {/* haven apps-framework patch: Apps launcher button, then pinned/open app buttons and
                    their divider, above Home - all gone together when there's nothing to launch. */}
                <AppsButton client={client} variant="spacebar" isPanelCollapsed={isPanelCollapsed} />
                <SpacePanelAppButtons client={client} isPanelCollapsed={isPanelCollapsed} />
                {deselectedMetaSpacesSection}
                {invites.map((s) => (
                    <SpaceItem
                        key={s.roomId}
                        space={s}
                        activeSpaces={activeSpaces}
                        isPanelCollapsed={isPanelCollapsed}
                        onExpand={() => setPanelCollapsed(false)}
                    />
                ))}
                {actualSpaces.map((s, i) => (
                    <Draggable key={s.roomId} draggableId={s.roomId} index={i}>
                        {(provided, snapshot) => (
                            <SpaceItem
                                {...provided.draggableProps}
                                dragHandleProps={provided.dragHandleProps}
                                key={s.roomId}
                                innerRef={provided.innerRef}
                                className={snapshot.isDragging ? "mx_SpaceItem_dragging" : undefined}
                                space={s}
                                activeSpaces={activeSpaces}
                                isPanelCollapsed={isPanelCollapsed}
                                onExpand={() => setPanelCollapsed(false)}
                            />
                        )}
                    </Draggable>
                ))}
                {children}
                {moduleSpaceItems.map((item) => (
                    <li
                        key={item.spaceKey}
                        className={classNames("mx_SpaceItem", {
                            collapsed: isPanelCollapsed,
                        })}
                        role="treeitem"
                        aria-selected={false} // TODO
                    >
                        <SpaceButton
                            {...item}
                            isNarrow={isPanelCollapsed}
                            size="32px"
                            selected={activeSpace === item.spaceKey}
                            onClick={() => {
                                sdkContext.spaceStore.setActiveSpace(item.spaceKey);
                                item.onSelected?.();
                            }}
                        />
                    </li>
                ))}
                {shouldShowComponent(UIComponent.CreateSpaces) && (
                    <CreateSpaceButton isPanelCollapsed={isPanelCollapsed} setPanelCollapsed={setPanelCollapsed} />
                )}
            </IndicatorScrollbar>
        );
    },
);

interface IProps {
    // haven apps-framework patch: DOM node (rendered by LeftPanel/RoomListPanel next to the search
    // bar) to portal the UserMenu into when the spaces bar is hidden — see Haven.showSpacesBar.
    userMenuPortalTarget?: HTMLDivElement | null;
}

const SpacePanel: React.FC<IProps> = ({ userMenuPortalTarget }) => {
    const sdkContext = useContext(SDKContext);
    const client = sdkContext.client!;
    // haven apps-framework patch
    const showSpacesBar = useSettingValue("Haven.showSpacesBar");
    const [dragging, setDragging] = useState(false);
    const [isPanelCollapsed, setPanelCollapsed] = useState(true);
    const ref = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        if (ref.current) UIStore.instance.trackElementDimensions("SpacePanel", ref.current);
        return () => UIStore.instance.stopTrackingElementDimensions("SpacePanel");
    }, []);

    useDispatcher(defaultDispatcher, (payload: ActionPayload) => {
        if (payload.action === Action.ToggleSpacePanel) {
            setPanelCollapsed(!isPanelCollapsed);
        }
    });

    const useNewRoomList = !LEGACY_ROOM_LIST_AVAILABLE || !useSettingValue("Haven.useOldRoomList");

    const userMenuVm = useCreateAutoDisposedViewModel(
        () =>
            new UserMenuViewModel(
                { ownProfileStore: OwnProfileStore.instance },
                defaultDispatcher,
                client,
                isPanelCollapsed,
            ),
    );

    useDispatcher(defaultDispatcher, (payload) => {
        if (payload.action === Action.ToggleUserMenu) {
            userMenuVm.setOpen(!userMenuVm.getSnapshot().open);
        }
    });

    useEffect(() => {
        // haven apps-framework patch: when relocated next to the search bar (spaces bar hidden),
        // isPanelCollapsed is meaningless (the panel it describes isn't shown) — always compact.
        userMenuVm.setExpanded(showSpacesBar && !isPanelCollapsed);
    }, [userMenuVm, isPanelCollapsed, showSpacesBar]);

    return (
        <RovingTabIndexProvider handleHomeEnd handleUpDown={!dragging}>
            {({ onKeyDownHandler, onDragEndHandler }) => (
                <DragDropContext
                    onDragStart={() => {
                        setDragging(true);
                    }}
                    onDragEnd={(result) => {
                        setDragging(false);
                        if (!result.destination) return; // dropped outside the list
                        sdkContext.spaceStore.moveRootSpace(result.source.index, result.destination.index);
                        onDragEndHandler();
                    }}
                >
                    <nav
                        className={classNames("mx_SpacePanel", {
                            collapsed: isPanelCollapsed,
                            newUi: useNewRoomList,
                            // haven apps-framework patch
                            haven_SpacePanel_hidden: !showSpacesBar,
                        })}
                        onKeyDown={(ev) => {
                            const navAction = getKeyBindingsManager().getNavigationAction(ev);
                            if (
                                navAction === KeyBindingAction.NextLandmark ||
                                navAction === KeyBindingAction.PreviousLandmark
                            ) {
                                LandmarkNavigation.findAndFocusNextLandmark(
                                    Landmark.ACTIVE_SPACE_BUTTON,
                                    navAction === KeyBindingAction.PreviousLandmark,
                                );
                                ev.stopPropagation();
                                ev.preventDefault();
                                return;
                            }
                            onKeyDownHandler(ev);
                        }}
                        ref={ref}
                        aria-label={_t("common|spaces")}
                    >
                        {/* haven apps-framework patch: when the spaces bar is hidden, portal the
                            UserMenu out to the slot LeftPanel/RoomListPanel render next to the
                            search bar instead of rendering it here (where it'd be invisible under
                            haven_SpacePanel_hidden) — same ViewModel instance either way. */}
                        {showSpacesBar || !userMenuPortalTarget ? (
                            <UserMenu vm={userMenuVm} className="mx_UserMenu" />
                        ) : (
                            createPortal(
                                <>
                                    <UserMenu vm={userMenuVm} className="mx_UserMenu haven_UserMenu_relocated" />
                                    {/* haven apps-framework patch: Apps button to the right of the
                                        relocated UserMenu, in both regular and app (e.g. Social) mode */}
                                    <AppsButton client={client} variant="compact" />
                                </>,
                                userMenuPortalTarget,
                            )
                        )}
                        <AccessibleButton
                            className={classNames("mx_SpacePanel_toggleCollapse", {
                                expanded: !isPanelCollapsed,
                            })}
                            onClick={() => setPanelCollapsed(!isPanelCollapsed)}
                            title={isPanelCollapsed ? _t("action|expand") : _t("action|collapse")}
                            caption={
                                <KeyboardShortcut
                                    value={{ ctrlOrCmdKey: true, shiftKey: true, key: "d" }}
                                    className="mx_SpacePanel_Tooltip_KeyboardShortcut"
                                />
                            }
                        >
                            <ChevronRightIcon />
                        </AccessibleButton>
                        <Droppable droppableId="top-level-spaces">
                            {(provided, snapshot) => (
                                <InnerSpacePanel
                                    {...provided.droppableProps}
                                    isPanelCollapsed={isPanelCollapsed}
                                    setPanelCollapsed={setPanelCollapsed}
                                    isDraggingOver={snapshot.isDraggingOver}
                                    innerRef={provided.innerRef}
                                >
                                    {provided.placeholder}
                                </InnerSpacePanel>
                            )}
                        </Droppable>

                        <ThreadsActivityCentre displayButtonLabel={!isPanelCollapsed} />

                        <QuickSettingsButton isPanelCollapsed={isPanelCollapsed} />
                    </nav>
                </DragDropContext>
            )}
        </RovingTabIndexProvider>
    );
};

export default SpacePanel;
