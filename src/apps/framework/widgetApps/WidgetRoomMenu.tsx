/*
 * Haven apps framework - the dropdown for the room a widget app runs in.
 */

import React, { type JSX, useState } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { LocationMenu, type LocationOption } from "../components/LocationMenu";
import { useAppSettings } from "../appSettings";
import { chooseRoomForWidget, roomsWithWidget, setWidgetRoom } from "./manageWidget";
import { widgetAppRoomId, type WidgetAppEntry } from "./widgetApps";
import { needsRoom } from "./widgetTemplate";

/** Rooms with the widget that are listed in the menu itself. */
const MAX_LISTED = 8;

interface Props {
    client: MatrixClient;
    entry: WidgetAppEntry;
}

export function WidgetRoomMenu({ client, entry }: Props): JSX.Element {
    useAppSettings(client, entry.id); // Re-render when it changes.
    const [busy, setBusy] = useState(false);
    const roomId = widgetAppRoomId(client, entry);
    const current = roomId ? client.getRoom(roomId) : null;

    const run = (change: Promise<void>): void => {
        setBusy(true);
        void change.finally(() => setBusy(false));
    };
    const rooms = roomsWithWidget(client, entry)
        .sort((a, b) => b.getLastActiveTimestamp() - a.getLastActiveTimestamp())
        .filter((room) => room !== current)
        .slice(0, MAX_LISTED);
    if (current) rooms.unshift(current);
    const options: LocationOption[] = rooms.map((room) => ({
        key: room.roomId,
        place: room,
        label: room.name,
        active: room.roomId === roomId,
        onSelect: () => run(setWidgetRoom(client, entry.id, room.roomId)),
    }));
    if (!needsRoom(entry.content)) {
        options.unshift({
            key: "none",
            place: "none",
            label: "No room",
            active: !roomId,
            onSelect: () => run(setWidgetRoom(client, entry.id, null)),
        });
    }

    return (
        <LocationMenu
            title="Room"
            current={roomId ? (current?.name ?? "A room you're not in") : "No room"}
            options={options}
            onChooseRoom={() => run(chooseRoomForWidget(client, entry))}
            disabled={busy}
        />
    );
}
