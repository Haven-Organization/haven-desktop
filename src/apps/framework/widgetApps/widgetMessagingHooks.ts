/*
 * Haven apps framework - what WidgetMessaging does for a widget that's one of the user's apps.
 *
 * The user can be asked to pick a room for the widget:
 *  - when a widget running without one asks to read or send a room's events, once each time it's
 *    run. Its request then goes on to fail or find nothing: it has no room yet;
 *  - when the widget asks for it, with the "software.haven.choose_room" action. It isn't part of
 *    the widget API: other clients say they don't know it.
 * Picking one starts the widget again, as the room is part of its URL.
 */

import { type ClientWidgetApi, type IWidgetApiRequest, WidgetApiFromWidgetAction } from "matrix-widget-api";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { type RunningWidgetApp } from "./runningWidget";

export const CHOOSE_ROOM_ACTION = "software.haven.choose_room";

/** Widget API actions on a room's events. */
const ROOM_ACTIONS: string[] = [
    WidgetApiFromWidgetAction.SendEvent,
    WidgetApiFromWidgetAction.MSC2876ReadEvents,
    WidgetApiFromWidgetAction.MSC3869ReadRelations,
];

/** Whether a request says for itself which room it's about. */
function namesRoom(data: unknown): boolean {
    const { room_id: roomId, room_ids: roomIds } = (data ?? {}) as Record<string, unknown>;
    return typeof roomId === "string" || Array.isArray(roomIds) || roomIds === "*";
}

export function hookWidgetApp(client: MatrixClient, widgetApi: ClientWidgetApi, app: RunningWidgetApp): void {
    const askRoom = (): void => {
        // Loaded when needed: it brings dialogs with it, which this file's own place at boot shouldn't.
        import("./manageWidget")
            .then(({ askRoomForRunningWidget }) => askRoomForRunningWidget(client, app.appId))
            .catch((e) => logger.error("Couldn't ask for a widget's room", e));
    };

    widgetApi.on(`action:${CHOOSE_ROOM_ACTION}`, (ev: CustomEvent<IWidgetApiRequest>) => {
        // An app with a world relay asks through that, one question at a time.
        if (app.relayOrigin) return;
        ev.preventDefault();
        widgetApi.transport.reply(ev.detail, {});
        askRoom();
    });

    if (app.roomId || app.relayOrigin) return;
    let asked = false;
    for (const action of ROOM_ACTIONS) {
        widgetApi.on(`action:${action}`, (ev: CustomEvent<IWidgetApiRequest>) => {
            if (asked || namesRoom(ev.detail.data)) return;
            asked = true;
            askRoom();
        });
    }
}
