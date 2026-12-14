/*
 * Haven apps framework — AppContextMenu
 *
 * Right-click menu for an app's button in the space bar (see SpacePanelAppButtons). Mirrors the
 * styling of SpaceContextMenu / HomeButtonContextMenu (same IconizedContextMenu building blocks)
 * so pinning an app looks and behaves like right-clicking a space.
 */

import React, { type JSX } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { CheckboxInput } from "@vector-im/compound-web";
import {
    ArrowRightIcon,
    BlockIcon,
    DeleteIcon,
    PopOutIcon,
    SettingsIcon,
} from "@vector-im/compound-design-tokens/assets/web/icons";

import {
    MenuItemCheckbox,
    type IProps as IContextMenuProps,
} from "../../../../element-web/apps/web/src/components/structures/ContextMenu";
import IconizedContextMenu, {
    IconizedContextMenuOption,
    IconizedContextMenuOptionList,
} from "../../../../element-web/apps/web/src/components/views/context_menus/IconizedContextMenu";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { type ViewRoomPayload } from "../../../../element-web/apps/web/src/dispatcher/payloads/ViewRoomPayload";
import { type OpenToTabPayload } from "../../../../element-web/apps/web/src/dispatcher/payloads/OpenToTabPayload";
import { UserTab } from "../../../../element-web/apps/web/src/components/views/dialogs/UserTab";
import { setAppPinned } from "../pinnedApps";
import { idsShownAs } from "../registry";
import { findWidgetApp, goToRoomLabel, widgetAppRoomId } from "../widgetApps/widgetApps";
import { type HavenApp } from "../types";
import { canPopOutApp, popOutApp } from "../appPopout/popOutApp";
import { findGameApp, gameMoves } from "../gameApps/gameApps";
import { confirmDisableApp } from "../disableApp";
import { confirmRemoveFromApps, getRemovableAppKind } from "../removeFromApps";
import { isInRoom } from "../gameApps/gameSource";

interface Props extends IContextMenuProps {
    app: HavenApp;
    client: MatrixClient;
    pinned: boolean;
    hideHeader?: boolean;
}

/** The room an app is about, and the message there, if any. */
function appTarget(client: MatrixClient, appId: string): { roomId: string; eventId?: string } | undefined {
    const widget = findWidgetApp(client, appId);
    if (widget) {
        const roomId = widgetAppRoomId(client, widget) ?? widget.linked?.roomId;
        return roomId ? { roomId } : undefined;
    }
    const game = findGameApp(client, appId);
    if (!game) return undefined;
    const moves = gameMoves(client, game);
    return moves.kind === "room" ? moves : game.origin;
}

export function AppContextMenu({ app, client, pinned, hideHeader, onFinished, ...props }: Props): JSX.Element {
    const Icon = app.Icon;
    // A widget or game, added by the user or bundled by the host, rather than a built-in app.
    const target = appTarget(client, app.id);
    const room = target && isInRoom(client, target.roomId) ? client.getRoom(target.roomId) : null;
    const removable = !!getRemovableAppKind(client, app.id);
    return (
        <IconizedContextMenu
            {...props}
            onFinished={onFinished}
            className="mx_SpacePanel_contextMenu haven_AppContextMenu"
            compact
        >
            {!hideHeader && (
                <div className="mx_SpacePanel_contextMenu_header haven_AppContextMenu_header">
                    {app.image ? (
                        <img className="haven_AppContextMenu_headerIcon" src={app.image} alt="" />
                    ) : (
                        <Icon className="haven_AppContextMenu_headerIcon" />
                    )}
                    <span>{app.name}</span>
                </div>
            )}
            <IconizedContextMenuOptionList first>
                {/* Not IconizedContextMenuCheckbox, whose check mark is on the right. */}
                <MenuItemCheckbox
                    className="mx_IconizedContextMenu_item"
                    label="Pin to sidebar"
                    active={pinned}
                    onClick={() => {
                        onFinished();
                        void setAppPinned(client, app.id, !pinned, idsShownAs(app.id));
                    }}
                >
                    {/* Only drawn: the menu item is what's clicked and read out. */}
                    <span className="haven_AppContextMenu_checkbox" aria-hidden>
                        <CheckboxInput tabIndex={-1} checked={pinned} onChange={() => {}} />
                    </span>
                    <span className="mx_IconizedContextMenu_label">Pin to sidebar</span>
                </MenuItemCheckbox>
                {canPopOutApp(client, app) && (
                    <IconizedContextMenuOption
                        icon={<PopOutIcon />}
                        label="Pop out"
                        onClick={() => {
                            onFinished();
                            // Straight from the click, so popup blockers allow the window.
                            popOutApp(client, app);
                        }}
                    />
                )}
                {app.SettingsComponent && (
                    <IconizedContextMenuOption
                        icon={<SettingsIcon />}
                        label="Settings"
                        onClick={() => {
                            onFinished();
                            // The app's own page in Settings > Apps.
                            defaultDispatcher.dispatch<OpenToTabPayload>({
                                action: Action.ViewUserSettings,
                                initialTabId: UserTab.Apps,
                                props: { initialAppId: app.id },
                            });
                        }}
                    />
                )}
            </IconizedContextMenuOptionList>
            <IconizedContextMenuOptionList>
                {room && (
                    <IconizedContextMenuOption
                        icon={<ArrowRightIcon />}
                        label={goToRoomLabel(room.name)}
                        onClick={() => {
                            onFinished();
                            defaultDispatcher.dispatch<ViewRoomPayload>({
                                action: Action.ViewRoom,
                                room_id: room.roomId,
                                event_id: target?.eventId,
                                highlighted: !!target?.eventId,
                                metricsTrigger: undefined,
                            });
                        }}
                    />
                )}
                {removable ? (
                    <IconizedContextMenuOption
                        icon={<DeleteIcon />}
                        label="Remove from Apps"
                        isDestructive
                        onClick={() => {
                            onFinished();
                            void confirmRemoveFromApps(client, app.id, app.name);
                        }}
                    />
                ) : (
                    <IconizedContextMenuOption
                        icon={<BlockIcon />}
                        label="Disable App"
                        isDestructive
                        onClick={() => {
                            onFinished();
                            void confirmDisableApp(client, app.id, app.name);
                        }}
                    />
                )}
            </IconizedContextMenuOptionList>
        </IconizedContextMenu>
    );
}
