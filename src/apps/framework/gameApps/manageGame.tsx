/*
 * Haven apps framework - changing where a game app keeps its moves, and resetting it, with the
 * questions the user is asked on the way. See gameMoves.ts for what moving them involves.
 */

import React from "react";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import Modal from "../../../../element-web/apps/web/src/Modal";
import ErrorDialog from "../../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import { type KeptUpdate } from "../../../../element-web/apps/web/src/utils/WebxdcUpdates";
import { WebxdcMovesFullError } from "../../../../element-web/apps/web/src/utils/WebxdcAccountUpdates";
import {
    loadWebxdcSave,
    storeWebxdcSave,
    webxdcSaveKey,
    type WebxdcSaveLocation,
    webxdcSaveSlot,
} from "../../../../element-web/apps/web/src/utils/webxdc";
import { type WebxdcMovesLocation } from "../../../../element-web/apps/web/src/utils/webxdcMovesLocation";
import { getAppSettings, setAppSettings } from "../appSettings";
import { askChoice } from "../components/ChoiceDialog";
import { pickRoom } from "../components/RoomPickerDialog";
import { gameMoves, gameSaveKey, gameSaves, type GameAppEntry } from "./gameApps";
import {
    findGameInRoom,
    hasMoves,
    postGame,
    readMoves,
    roomsForMoves,
    sameMoves,
    setGameMoves,
    wouldExposeKey,
    writeMoves,
} from "./gameMoves";
import { withGamePaused } from "./gameRuns";
import { GameUnavailableError, isInRoom, loadGameFile } from "./gameSource";
import { clearStoredGames, hasSave, storedGame, type StoredGame } from "./gameStorage";

/** A place for moves that a message has yet to be posted for. */
type Target = WebxdcMovesLocation | { kind: "newPost"; room: Room };

/** What the game's save and moves are kept under, reading its file for it if it's never been opened. */
async function requireSaveKey(client: MatrixClient, entry: GameAppEntry): Promise<string> {
    return gameSaveKey(client, entry) ?? webxdcSaveKey(await (await loadGameFile(client, entry)).arrayBuffer());
}

/** Where moves are, for a sentence. */
export function describeMoves(client: MatrixClient, moves: WebxdcMovesLocation): string {
    switch (moves.kind) {
        case "account":
            return "My Account";
        case "none":
            return "None";
        case "room":
            return client.getRoom(moves.roomId)?.name ?? "A room you're not in";
    }
}

function showFailure(title: string, e: unknown): void {
    logger.error(title, e);
    let description = "Check your connection and try again.";
    if (e instanceof WebxdcMovesFullError) description = "Your account doesn't have enough space left for these moves.";
    else if (e instanceof GameUnavailableError && e.problem !== "download") {
        description = "The message with this game's file isn't available any more.";
    }
    Modal.createDialog(ErrorDialog, { title, description });
}

/** `made`: the moves of a game that keeps none, to keep there. */
async function movesTo(
    client: MatrixClient,
    entry: GameAppEntry,
    target: Target,
    made?: () => KeptUpdate[],
): Promise<void> {
    const from = gameMoves(client, entry);
    if (target.kind !== "newPost" && sameMoves(from, target)) return;

    const saveKey = await requireSaveKey(client, entry);
    const read = made ? async () => made() : () => readMoves(client, from, saveKey);
    const moves = await read();

    // Moves the user was just offered to keep are copied without asking again.
    let copy = made ? moves : undefined;
    let to: Target = target;
    if (!made && moves.length && target.kind !== "none") {
        const choice = await askChoice(
            "Copy your moves?",
            <p>
                {entry.name} has moves in {describeMoves(client, from)}. Copy them to the new place, or start from
                what&apos;s there?
            </p>,
            [
                { id: "copy", label: "Copy my moves", kind: "primary" },
                { id: "skip", label: "Switch without copying" },
            ],
        );
        if (!choice) return;
        if (choice === "copy") copy = moves;
    }
    if (copy && target.kind !== "newPost" && (await hasMoves(client, target, saveKey))) {
        const room = target.kind === "room" ? client.getRoom(target.roomId) : undefined;
        const choice = await askChoice(
            "There are already moves there",
            room ? (
                <p>
                    This game already has moves in {room.name}. They can&apos;t be replaced, but you can post a new copy
                    of the game there with your moves. The one there now stays as it is.
                </p>
            ) : (
                <p>Your account already has moves for this game. Copying replaces them, for good.</p>
            ),
            [
                room
                    ? { id: "overwrite", label: "Start a new game there with my moves", kind: "primary" }
                    : { id: "overwrite", label: "Overwrite", kind: "danger" },
                { id: "skip", label: "Switch without copying" },
            ],
        );
        if (!choice) return;
        if (choice === "skip") copy = undefined;
        else if (room) to = { kind: "newPost", room };
    }
    if (to.kind === "newPost") {
        const { room } = to;
        const choice = await askChoice(
            `Post ${entry.name} in ${room.name}?`,
            <>
                <p>
                    To keep its moves there, the game is posted in {room.name} as a message. Everyone in the room can
                    play it{copy ? " and see your moves" : ""}.
                </p>
                {wouldExposeKey(client, room, entry) && (
                    <p>
                        <b>This game&apos;s file is encrypted, and {room.name} isn&apos;t.</b> Posting it there makes
                        its key readable to the server and everyone in the room.
                    </p>
                )}
            </>,
            [{ id: "post", label: "Post it", kind: "primary" }],
        );
        if (!choice) return;
    }

    await withGamePaused(entry.id, saveKey, async () => {
        // Any made while the questions were open are copied too.
        const latest = copy && (await read());
        const location = to.kind === "newPost" ? await postGame(client, to.room, entry) : to;
        if (latest) await writeMoves(client, location, saveKey, latest, entry.name);
        await setGameMoves(client, entry.id, location);
    });
}

/** Changes where a game keeps its moves, asking the user what that needs asking. */
export async function switchGameMoves(
    client: MatrixClient,
    entry: GameAppEntry,
    target: WebxdcMovesLocation,
): Promise<void> {
    try {
        await movesTo(client, entry, target);
    } catch (e) {
        showFailure("Couldn't change where the game's moves are kept", e);
    }
}

/** Has the user pick a room for the game's moves. `made`: those of a game that keeps none, to keep there. */
export async function chooseRoomForMoves(
    client: MatrixClient,
    entry: GameAppEntry,
    made?: () => KeptUpdate[],
): Promise<void> {
    const room = await pickRoom(
        `Keep ${entry.name}'s moves in a room`,
        "Other people in the room can join the game. If it isn't there yet, it's posted as a message.",
        roomsForMoves(client),
    );
    if (!room) return;
    try {
        await movesTo(client, entry, findGameInRoom(room, entry) ?? { kind: "newPost", room }, made);
    } catch (e) {
        showFailure("Couldn't change where the game's moves are kept", e);
    }
}

/**
 * A game whose moves are kept nowhere has made one: says so, and offers to keep them. The ones made
 * so far, `made`, are kept too.
 */
export async function offerToKeepMoves(
    client: MatrixClient,
    entry: GameAppEntry,
    made: () => KeptUpdate[],
): Promise<void> {
    if (getAppSettings(client, entry.id).warnUnkept === false) return;
    // The question can't be seen over a game that fills the screen.
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    const choice = await askChoice(
        `${entry.name} wants to store a move`,
        <p>
            Its moves are set to None, so it loses them when it&apos;s closed. Some games keep your progress in their
            moves. Do you want to keep them?
        </p>,
        [
            { id: "account", label: "Keep them in My Account", kind: "primary", caption: "Single player." },
            { id: "room", label: "Keep them in a room…", caption: "Other people in the room can play too." },
            { id: "never", label: "Don't keep them, and don't ask again for this game" },
        ],
    );
    try {
        if (choice === "account") await movesTo(client, entry, { kind: "account" }, made);
        else if (choice === "room") await chooseRoomForMoves(client, entry, made);
        else if (choice === "never") await setAppSettings(client, entry.id, { warnUnkept: false });
    } catch (e) {
        showFailure("Couldn't keep the game's moves", e);
    }
}

/** Where a save is, for a sentence. */
export function describeSaves(client: MatrixClient, saves: WebxdcSaveLocation): string {
    if (saves.kind === "account") return "My Account";
    return client.getRoom(saves.roomId)?.name ?? "A room you're not in";
}

async function saveTo(client: MatrixClient, entry: GameAppEntry, to: WebxdcSaveLocation): Promise<void> {
    const from = gameSaves(client, entry);
    const saveKey = await requireSaveKey(client, entry);
    if (webxdcSaveSlot(saveKey, from) === webxdcSaveSlot(saveKey, to)) return;

    let copy = false;
    const canRead = from.kind === "account" || isInRoom(client, from.roomId);
    const thereAlready = await hasSave(client, saveKey, to);
    if (canRead && (await hasSave(client, saveKey, from))) {
        const there = describeSaves(client, to);
        const choice = await askChoice(
            "Copy your save?",
            <p>
                {entry.name} has a save in {describeSaves(client, from)}.{" "}
                {thereAlready
                    ? `${there} has one too. Copy yours over it, or go on from the one there?`
                    : `${there} doesn't have one yet: without copying, the game starts over.`}
            </p>,
            [
                { id: "copy", label: "Copy my save", kind: "primary" },
                { id: "skip", label: thereAlready ? "Use the save there" : "Start over there" },
            ],
        );
        if (!choice) return;
        copy = choice === "copy";
    }
    if (copy && thereAlready) {
        const choice = await askChoice(
            "There's already a save there",
            <p>{describeSaves(client, to)} already has a save of this game. Copying replaces it, for good.</p>,
            [
                { id: "overwrite", label: "Overwrite", kind: "danger" },
                { id: "skip", label: "Switch without copying" },
            ],
        );
        if (!choice) return;
        copy = choice === "overwrite";
    }

    await withGamePaused(entry.id, saveKey, async () => {
        // Read once the game has been stopped, so it's the latest.
        const save = copy ? await loadWebxdcSave(client, saveKey, from) : null;
        if (copy && !save) throw new Error("The save to copy couldn't be read");
        if (save && !(await storeWebxdcSave(client, saveKey, save.data, entry.name, to))) {
            throw new Error("The save is too big to copy");
        }
        await setAppSettings(client, entry.id, { saves: to });
    });
}

/** Changes where a game's save is kept, asking the user what that needs asking. */
export async function switchGameSaves(
    client: MatrixClient,
    entry: GameAppEntry,
    to: WebxdcSaveLocation,
): Promise<void> {
    try {
        await saveTo(client, entry, to);
    } catch (e) {
        showFailure("Couldn't change where the game's save is kept", e);
    }
}

/** Has the user pick a room for the game's save. */
export async function chooseRoomForSaves(client: MatrixClient, entry: GameAppEntry): Promise<void> {
    const room = await pickRoom(
        `Keep ${entry.name}'s save in a room`,
        "It's a save of its own, in your account data for that room. Only you can see it.",
        client.getVisibleRooms().filter((r) => isInRoom(client, r.roomId) && !r.isSpaceRoom()),
    );
    if (room) await switchGameSaves(client, entry, { kind: "room", roomId: room.roomId });
}

/** Asks what to reset, and resets the game: the save it's using, and its moves in the account. */
export async function resetGame(client: MatrixClient, entry: GameAppEntry): Promise<void> {
    const saveKey = gameSaveKey(client, entry);
    if (!saveKey) return;
    const stored = gameDataInUse(client, entry);
    const inRoom = gameMoves(client, entry).kind === "room";
    const hasMovesKept = stored.some((game) => game.movesBytes > 0);
    const hasSaveKept = stored.some((game) => game.saveBytes > 0);
    const saves = gameSaves(client, entry);
    const choice = await askChoice(
        `Reset ${entry.name}?`,
        <>
            <p>This can&apos;t be undone.</p>
            {saves.kind === "room" && <p>Its save in {describeSaves(client, saves)} is deleted, not any elsewhere.</p>}
            {inRoom && !entry.flash && <p>Moves in a room stay there: they belong to everyone playing.</p>}
        </>,
        hasMovesKept
            ? [
                  ...(hasSaveKept
                      ? ([{ id: "all", label: "Delete its save and moves", kind: "danger" }] as const)
                      : []),
                  { id: "moves", label: "Delete its moves only", kind: hasSaveKept ? "danger_outline" : "danger" },
              ]
            : [{ id: "all", label: "Delete its save", kind: "danger" }],
    );
    if (!choice) return;
    try {
        await withGamePaused(entry.id, saveKey, () =>
            // Looked up again: stopping the game may have saved it.
            clearStoredGames(client, gameDataInUse(client, entry), { save: choice === "all", moves: true }),
        );
    } catch (e) {
        showFailure("Couldn't reset the game", e);
    }
}

/** What a game app keeps where it keeps it now: the save it's using, and its moves in the account. */
export function gameDataInUse(client: MatrixClient, entry: GameAppEntry): StoredGame[] {
    const saveKey = gameSaveKey(client, entry);
    if (!saveKey) return [];
    const inUse = webxdcSaveSlot(saveKey, gameSaves(client, entry));
    return storedGame(client, saveKey)
        .map((game) => (webxdcSaveSlot(saveKey, game.location) === inUse ? game : { ...game, saveBytes: 0 }))
        .filter((game) => game.saveBytes > 0 || game.movesBytes > 0);
}
