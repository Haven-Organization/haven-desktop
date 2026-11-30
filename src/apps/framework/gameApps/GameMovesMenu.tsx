/*
 * Haven apps framework - the dropdown for where a webxdc game keeps its moves.
 */

import React, { type JSX, useState } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { type WebxdcMovesLocation } from "../../../../element-web/apps/web/src/utils/webxdcMovesLocation";
import { LocationMenu, type LocationOption } from "../components/LocationMenu";
import { useAppSettings } from "../appSettings";
import { gameMoves, type GameAppEntry } from "./gameApps";
import { sameMoves } from "./gameMoves";
import { isInRoom } from "./gameSource";
import { chooseRoomForMoves, describeMoves, switchGameMoves } from "./manageGame";

interface Props {
    client: MatrixClient;
    entry: GameAppEntry;
}

export function GameMovesMenu({ client, entry }: Props): JSX.Element {
    useAppSettings(client, entry.id); // Re-render when it changes.
    const [busy, setBusy] = useState(false);
    const current = gameMoves(client, entry);

    const places: WebxdcMovesLocation[] = [{ kind: "account" }, { kind: "none" }];
    if (current.kind === "room") places.push(current);
    const { origin } = entry;
    if (origin && isInRoom(client, origin.roomId)) {
        const there: WebxdcMovesLocation = { kind: "room", roomId: origin.roomId, eventId: origin.eventId };
        if (!places.some((place) => sameMoves(place, there))) places.push(there);
    }

    const run = (change: Promise<void>): void => {
        setBusy(true);
        void change.finally(() => setBusy(false));
    };
    const labels = {
        account: "My Account (Single Player)",
        none: "None (Single Player)",
    };
    const options: LocationOption[] = places.map((place) => ({
        key: place.kind === "room" ? place.eventId : place.kind,
        place: place.kind === "room" ? client.getRoom(place.roomId) : place.kind,
        label: place.kind === "room" ? describeMoves(client, place) : labels[place.kind],
        active: sameMoves(place, current),
        onSelect: () => run(switchGameMoves(client, entry, place)),
    }));

    return (
        <LocationMenu
            title="Moves"
            current={describeMoves(client, current)}
            options={options}
            onChooseRoom={() => run(chooseRoomForMoves(client, entry))}
            disabled={busy}
        />
    );
}
