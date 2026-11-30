/*
 * Haven apps framework - the dropdown for where a game's save is kept.
 */

import React, { type JSX, useState } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { type WebxdcSaveLocation } from "../../../../element-web/apps/web/src/utils/webxdc";
import { LocationMenu, type LocationOption } from "../components/LocationMenu";
import { useAppSettings } from "../appSettings";
import { useStoredGames } from "./useStoredGames";
import { gameSaveKey, gameSaves, type GameAppEntry } from "./gameApps";
import { storedGame } from "./gameStorage";
import { isInRoom } from "./gameSource";
import { chooseRoomForSaves, describeSaves, switchGameSaves } from "./manageGame";

interface Props {
    client: MatrixClient;
    entry: GameAppEntry;
}

export function GameSavesMenu({ client, entry }: Props): JSX.Element {
    useAppSettings(client, entry.id); // Re-render when it changes.
    useStoredGames(client);
    const [busy, setBusy] = useState(false);
    const current = gameSaves(client, entry);

    // The account, the room it's in now or came from, and any other room with a save of it.
    const roomIds = new Set<string>();
    if (current.kind === "room") roomIds.add(current.roomId);
    if (entry.origin && isInRoom(client, entry.origin.roomId)) roomIds.add(entry.origin.roomId);
    const saveKey = gameSaveKey(client, entry);
    const withSave = new Set<string>();
    for (const { location, saveBytes } of saveKey ? storedGame(client, saveKey) : []) {
        if (!saveBytes) continue;
        withSave.add(location.kind === "room" ? location.roomId : location.kind);
        if (location.kind === "room" && isInRoom(client, location.roomId)) roomIds.add(location.roomId);
    }
    const places: WebxdcSaveLocation[] = [
        { kind: "account" },
        ...[...roomIds].map((roomId) => ({ kind: "room" as const, roomId })),
    ];

    const run = (change: Promise<void>): void => {
        setBusy(true);
        void change.finally(() => setBusy(false));
    };
    const options: LocationOption[] = places.map((place) => ({
        key: place.kind === "room" ? place.roomId : place.kind,
        place: place.kind === "room" ? client.getRoom(place.roomId) : "account",
        label:
            describeSaves(client, place) +
            (withSave.has(place.kind === "room" ? place.roomId : place.kind) ? "" : " (no save yet)"),
        active:
            place.kind === "room"
                ? current.kind === "room" && current.roomId === place.roomId
                : current.kind === "account",
        onSelect: () => run(switchGameSaves(client, entry, place)),
    }));

    return (
        <LocationMenu
            title="Save"
            current={describeSaves(client, current)}
            options={options}
            onChooseRoom={() => run(chooseRoomForSaves(client, entry))}
            disabled={busy}
        />
    );
}
