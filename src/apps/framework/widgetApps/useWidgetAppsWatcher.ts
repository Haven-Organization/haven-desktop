/*
 * Haven apps framework - keeps widget apps in step with their rooms
 *
 *  - A change to the copy a widget was added from is taken when it's covered (widgetUpdates.ts), so
 *    the spaces bar shows its current look without opening the app first.
 *  - When the user removes a widget from the room its app runs in (here or on another device), the
 *    app goes on without a room. When someone else does, the app's page says so (WidgetAppView.tsx).
 *
 * Checks every widget app once when mounted, which catches changes made while this client was
 * closed, then watches for new ones. Mounted once, by SpacePanelAppButtons: SpacePanel stays
 * mounted for the whole session, even while the spaces bar is hidden.
 */

import { useEffect } from "react";
import { type MatrixClient, type MatrixEvent, RoomStateEvent, KnownMembership } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { setAppSettings } from "../appSettings";
import { getBundledWidgets } from "../bundledApps";
import {
    findWidgetInRoom,
    getWidgetAppEntries,
    LEGACY_WIDGET_TYPE,
    widgetAppRoomId,
    type WidgetAppEntry,
} from "./widgetApps";
import { followWidgetUpdate } from "./widgetUpdates";
import { needsRoom, widgetTemplate } from "./widgetTemplate";

/** Whether this state event is the user removing a widget. */
export function isOwnRemoval(ev: MatrixEvent | null, me: string): boolean {
    return !!ev && ev.getType() === LEGACY_WIDGET_TYPE && ev.getSender() === me && !ev.getContent()?.url;
}

/** Whether a removed widget's event was of the app's widget. */
function wasWidgetOf(ev: MatrixEvent, entry: WidgetAppEntry): boolean {
    const before = ev.getPrevContent()?.url;
    if (typeof before === "string") return widgetTemplate(before) === entry.content.url;
    return entry.linked?.roomId === ev.getRoomId() && entry.linked?.widgetId === ev.getStateKey();
}

/** The widget apps whose widgets the user has removed from the rooms they run in. */
export function findOwnRemovals(client: MatrixClient): string[] {
    const me = client.getUserId();
    if (!me) return [];
    return [...getWidgetAppEntries(client), ...getBundledWidgets()]
        .filter((entry) => {
            if (needsRoom(entry.content)) return false; // Its page asks for another room.
            const roomId = widgetAppRoomId(client, entry);
            const room = roomId ? client.getRoom(roomId) : null;
            if (room?.getMyMembership() !== KnownMembership.Join || findWidgetInRoom(room, entry)) return false;
            return room.currentState
                .getStateEvents(LEGACY_WIDGET_TYPE)
                .some((ev) => isOwnRemoval(ev, me) && wasWidgetOf(ev, entry));
        })
        .map((entry) => entry.id);
}

export function useWidgetAppsWatcher(client: MatrixClient): void {
    useEffect(() => {
        const check = (): void => {
            for (const appId of findOwnRemovals(client)) {
                setAppSettings(client, appId, { roomId: null }).catch((e) =>
                    logger.warn("Couldn't take a removed widget's app out of its room", e),
                );
            }
        };
        const follow = (entries: WidgetAppEntry[]): void => {
            for (const entry of entries) {
                followWidgetUpdate(client, entry).catch((e) => logger.warn("Couldn't update a widget app", e));
            }
        };
        check();
        follow(getWidgetAppEntries(client));

        const onStateEvent = (ev: MatrixEvent): void => {
            if (ev.getType() !== LEGACY_WIDGET_TYPE) return;
            check();
            const roomId = ev.getRoomId();
            follow(
                getWidgetAppEntries(client).filter(
                    ({ linked }) => linked?.roomId === roomId && linked?.widgetId === ev.getStateKey(),
                ),
            );
        };
        client.on(RoomStateEvent.Events, onStateEvent);
        return () => {
            client.removeListener(RoomStateEvent.Events, onStateEvent);
        };
    }, [client]);
}
