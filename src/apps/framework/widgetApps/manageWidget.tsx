/*
 * Haven apps framework - choosing the room a widget app runs in.
 */

import React from "react";
import { KnownMembership, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import Modal from "../../../../element-web/apps/web/src/Modal";
import ErrorDialog from "../../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import { askChoice } from "../components/ChoiceDialog";
import { pickRoom } from "../components/RoomPickerDialog";
import { setAppSettings } from "../appSettings";
import {
    addWidgetToRoom,
    canAddWidgetToRoom,
    findWidgetApp,
    findWidgetInRoom,
    type WidgetAppEntry,
} from "./widgetApps";
import { widgetAppName } from "./widgetAppName";

function joinedRooms(client: MatrixClient): Room[] {
    return client
        .getVisibleRooms()
        .filter((room) => room.getMyMembership() === KnownMembership.Join && !room.isSpaceRoom());
}

/** Rooms that have the widget. */
export function roomsWithWidget(client: MatrixClient, entry: WidgetAppEntry): Room[] {
    return joinedRooms(client).filter((room) => findWidgetInRoom(room, entry));
}

/** Sets the room a widget app runs in, or (null) none. */
export async function setWidgetRoom(client: MatrixClient, appId: string, roomId: string | null): Promise<void> {
    try {
        await setAppSettings(client, appId, { roomId });
    } catch (e) {
        logger.error("Couldn't set a widget's room", e);
        Modal.createDialog(ErrorDialog, {
            title: "Couldn't change the widget's room",
            description: "Check your connection and try again.",
        });
    }
}

/** Asks whether to add the widget to a room that doesn't have it, and adds it. Resolves to whether it did. */
export async function confirmAddWidgetToRoom(
    client: MatrixClient,
    room: Room,
    entry: WidgetAppEntry,
): Promise<boolean> {
    const name = widgetAppName(entry);
    const choice = await askChoice(
        `Add ${name} to ${room.name}?`,
        <p>
            {room.name} doesn&apos;t have {name}. Adding it puts it in the room&apos;s extensions, for everyone there.
        </p>,
        [{ id: "add", label: "Add it", kind: "primary" }],
    );
    if (!choice) return false;
    try {
        await addWidgetToRoom(client, room, entry);
        return true;
    } catch (e) {
        logger.error("Couldn't add a widget to a room", e);
        Modal.createDialog(ErrorDialog, {
            title: "Couldn't add the widget to the room",
            description: "You may no longer be allowed to add widgets to this room.",
        });
        return false;
    }
}

/** Has the user pick the room a widget app runs in, adding the widget there if need be. */
export async function chooseRoomForWidget(client: MatrixClient, entry: WidgetAppEntry, reason?: string): Promise<void> {
    const name = widgetAppName(entry);
    const room = await pickRoom(
        `Choose a room for ${name}`,
        reason ?? "These are the rooms that have it, and those where you can add it.",
        joinedRooms(client).filter(
            (candidate) => findWidgetInRoom(candidate, entry) || canAddWidgetToRoom(client, candidate, entry),
        ),
    );
    if (!room) return;
    if (!findWidgetInRoom(room, entry) && !(await confirmAddWidgetToRoom(client, room, entry))) return;
    await setWidgetRoom(client, entry.id, room.roomId);
}

let asking = false;

/** A widget app running now needs a room: has the user pick one. One question at a time. */
export async function askRoomForRunningWidget(client: MatrixClient, appId: string): Promise<void> {
    const entry = findWidgetApp(client, appId);
    if (!entry || asking) return;
    asking = true;
    try {
        await chooseRoomForWidget(client, entry, `${widgetAppName(entry)} needs a room for that.`);
    } finally {
        asking = false;
    }
}
