/*
 * Haven apps framework - what WidgetMessaging does for a widget that's one of the user's apps.
 *
 * The user can be asked to pick a room for the widget:
 *  - when a widget running without one asks to read or send a room's events, once each time it's
 *    run. Its request then goes on to fail or find nothing: it has no room yet;
 *  - when the widget asks for it, with the "software.haven.choose_room" action. It isn't part of
 *    the widget API: other clients say they don't know it.
 * Picking one starts the widget again, as the room is part of its URL.
 *
 * Any widget, an app or not, can also ask Haven to open Social's Create Profile dialog with the
 * "software.haven.create_profile" action (see hookCreateProfile).
 */

import {
    type ClientWidgetApi,
    type IWidgetApiRequest,
    type IWidgetApiResponseData,
    WidgetApiFromWidgetAction,
} from "matrix-widget-api";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { type RunningWidgetApp } from "./runningWidget";

export const CHOOSE_ROOM_ACTION = "software.haven.choose_room";
export const CREATE_PROFILE_ACTION = "software.haven.create_profile";

/** Whether a Create Profile dialog a widget asked for is open now, so another ask doesn't open a second. */
let creatingProfile = false;

/**
 * Lets any widget ask for Social's Create Profile dialog, which makes the user's MSC4501 profile
 * room: the bridges' widgets do when the user reposts with no bridge account and no profile room.
 * The widget is answered once the dialog is open, not when the user is done with it (it doesn't
 * wait that long); it finds the new room itself among the user's rooms. It isn't part of the
 * widget API: other clients say they don't know it.
 */
export function hookCreateProfile(client: MatrixClient, widgetApi: ClientWidgetApi): void {
    widgetApi.on(`action:${CREATE_PROFILE_ACTION}`, (ev: CustomEvent<IWidgetApiRequest>) => {
        ev.preventDefault();
        if (creatingProfile) {
            widgetApi.transport.reply(ev.detail, {});
            return;
        }
        creatingProfile = true;
        // Loaded when needed: it brings dialogs with it, which this file's own place at boot shouldn't.
        import("../../social/utils/createSocialRoom")
            .then(({ openCreateProfileDialog }) => {
                // Opens the dialog straight away; settles once the user is done with it.
                const done = openCreateProfileDialog(client);
                widgetApi.transport.reply(ev.detail, {});
                return done;
            })
            .catch((e) => {
                logger.error("Couldn't open Create Profile for a widget", e);
                widgetApi.transport.reply(ev.detail, {
                    error: { message: "Couldn't open Create Profile" },
                } as unknown as IWidgetApiResponseData);
            })
            .finally(() => {
                creatingProfile = false;
            });
    });
}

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
