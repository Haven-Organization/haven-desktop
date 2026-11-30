/*
 * Haven apps framework — AppContextMenu
 *
 * Right-click menu for an app's button in the space bar (see SpacePanelAppButtons). Mirrors the
 * styling of SpaceContextMenu / HomeButtonContextMenu (same IconizedContextMenu building blocks)
 * so pinning an app looks and behaves like right-clicking a space.
 */

import React, { type JSX } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { type IProps as IContextMenuProps } from "../../../../element-web/apps/web/src/components/structures/ContextMenu";
import IconizedContextMenu, {
    IconizedContextMenuCheckbox,
    IconizedContextMenuOption,
    IconizedContextMenuOptionList,
} from "../../../../element-web/apps/web/src/components/views/context_menus/IconizedContextMenu";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { type ViewRoomPayload } from "../../../../element-web/apps/web/src/dispatcher/payloads/ViewRoomPayload";
import { setAppPinned } from "../pinnedApps";
import { findWidgetApp, goToRoomLabel, widgetAppRoomId } from "../widgetApps/widgetApps";
import { type HavenApp } from "../types";
import { canPopOutApp, popOutApp } from "../appPopout/popOutApp";
import { findGameApp, gameMoves } from "../gameApps/gameApps";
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
        <IconizedContextMenu {...props} onFinished={onFinished} className="mx_SpacePanel_contextMenu" compact>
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
                <IconizedContextMenuCheckbox
                    label="Pin to sidebar"
                    active={pinned}
                    onClick={() => {
                        onFinished();
                        void setAppPinned(client, app.id, !pinned);
                    }}
                />
                {canPopOutApp(client, app) && (
                    <IconizedContextMenuOption
                        label="Pop out"
                        onClick={() => {
                            onFinished();
                            // Straight from the click, so popup blockers allow the window.
                            popOutApp(client, app);
                        }}
                    />
                )}
            </IconizedContextMenuOptionList>
            {(room || removable) && (
                <IconizedContextMenuOptionList>
                    {room && (
                        <IconizedContextMenuOption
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
                    {removable && (
                        <IconizedContextMenuOption
                            label="Remove from Apps"
                            isDestructive
                            onClick={() => {
                                onFinished();
                                void confirmRemoveFromApps(client, app.id, app.name);
                            }}
                        />
                    )}
                </IconizedContextMenuOptionList>
            )}
        </IconizedContextMenu>
    );
}
