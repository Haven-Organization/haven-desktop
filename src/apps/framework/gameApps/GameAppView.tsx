/*
 * Haven apps framework - a game opened as an app
 *
 * The page a game app opens: the game, filling the page and playing as it opens, with where its
 * moves are kept in the header. See gameApps.ts for what a game app is.
 *
 * When a game's file can't be had (its encrypted file's message was deleted, or the user left the
 * room), the page says why instead.
 */

import React, { type JSX, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type MatrixClient, RoomEvent } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";
import { PopOutIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { WebxdcPopoutStore } from "../../../../element-web/apps/web/src/utils/WebxdcPopoutStore";
import {
    usesWebxdcMoves,
    type WebxdcArchive,
    type WebxdcSaveLocation,
} from "../../../../element-web/apps/web/src/utils/webxdc";
import { type WebxdcMovesLocation } from "../../../../element-web/apps/web/src/utils/webxdcMovesLocation";
import {
    WebxdcGame,
    type WebxdcGameApp,
    type WebxdcGameControl,
} from "../../../../element-web/apps/web/src/components/views/messages/WebxdcGame";
import { AppPageOptionsMenu } from "../components/AppPageOptionsMenu";
import { getAppSettings, setAppSettings, useAppSettings } from "../appSettings";
import { confirmRemoveFromApps } from "../removeFromApps";
import {
    findGameApp,
    gameMoves,
    gameSaves,
    noteGameAppOpen,
    updateGameApp,
    useGameAppEntries,
    type GameAppEntry,
} from "./gameApps";
import { GameMovesMenu } from "./GameMovesMenu";
import { GameSavesMenu } from "./GameSavesMenu";
import { isGamePaused, noteGameOnPage, subscribeToGameRuns } from "./gameRuns";
import {
    fetchGameEvent,
    GameUnavailableError,
    type GameProblem,
    isInRoom,
    loadGameFile,
    standInEvent,
} from "./gameSource";
import { GameControllerIcon } from "./GameControllerIcon";
import { gameDataInUse, offerToKeepMoves, resetGame, switchGameSaves } from "./manageGame";
import { popOutGameApp } from "./popOutGameApp";

/** How long to wait before downloading again after a failure, such as no connection yet at startup. */
const RETRY_DELAYS_MS = [2000, 4000, 8000];

/** A game's file, tried again a few times when the download fails. */
async function loadWithRetries(client: MatrixClient, entry: GameAppEntry, isGone: () => boolean): Promise<Blob> {
    for (const delay of RETRY_DELAYS_MS) {
        try {
            return await loadGameFile(client, entry);
        } catch (e) {
            if (!(e instanceof GameUnavailableError) || e.problem !== "download" || isGone()) throw e;
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
    }
    return loadGameFile(client, entry);
}

/** Keeps what's learned about a game by opening it: what it's known by, and where else its file is. */
async function learnFromArchive(client: MatrixClient, entry: GameAppEntry, archive: WebxdcArchive): Promise<void> {
    const usesMoves = !entry.flash && usesWebxdcMoves(archive);
    if (entry.bundled) {
        const known = getAppSettings(client, entry.id);
        if (known.saveKey !== archive.saveKey || known.usesMoves !== usesMoves) {
            await setAppSettings(client, entry.id, { saveKey: archive.saveKey, usesMoves });
        }
        return;
    }
    if (entry.saveKey === archive.saveKey && entry.usesMoves === usesMoves) return;
    const change: Parameters<typeof updateGameApp>[2] = { saveKey: archive.saveKey, usesMoves };
    // A game from an old link to its message: from now on, only an encrypted one needs the message.
    if (entry.source.kind === "event") {
        const { roomId, eventId } = entry.source;
        const content = (await fetchGameEvent(client, roomId, eventId).catch(() => null))?.getContent();
        if (content) {
            change.fileName = content.filename ?? content.body;
            change.mimetype = content.info?.mimetype;
            change.size = content.info?.size;
            if (!content.file && typeof content.url === "string") change.source = { kind: "mxc", url: content.url };
        }
    }
    await updateGameApp(client, entry.id, change);
}

function Unavailable({
    problem,
    entry,
    onRemove,
}: {
    problem: GameProblem;
    entry: GameAppEntry;
    onRemove: () => void;
}): JSX.Element {
    const roomName = entry.origin?.roomName ?? "its room";
    let title: string;
    let text: string;
    switch (problem) {
        case "left":
            title = "You're not in this game's room";
            text = `The file of ${entry.name} is with the message it was shared in, in ${roomName}, and you're no longer a member there.`;
            break;
        case "deleted":
            title = "This game was deleted";
            text = `The message with the file of ${entry.name} has been deleted.`;
            break;
        default:
            title = "Couldn't find this game";
            text = `The message with the file of ${entry.name} couldn't be found.`;
    }
    return (
        <div className="haven_WidgetAppView_unavailable">
            <h2>{title}</h2>
            <p>{text}</p>
            <div className="haven_WidgetAppView_unavailableButtons">
                <AccessibleButton kind="primary" onClick={onRemove}>
                    Remove from Apps
                </AccessibleButton>
            </div>
        </div>
    );
}

/** The moves' place, the same object for as long as it's the same place. */
function useGameMoves(client: MatrixClient, entry: GameAppEntry | undefined): WebxdcMovesLocation {
    const moves: WebxdcMovesLocation = entry ? gameMoves(client, entry) : { kind: "none" };
    const key = JSON.stringify(moves);
    return useMemo(() => JSON.parse(key) as WebxdcMovesLocation, [key]);
}

/** The save's place, the same object for as long as it's the same place. */
function useGameSaves(client: MatrixClient, entry: GameAppEntry | undefined): WebxdcSaveLocation {
    const key = JSON.stringify(entry ? gameSaves(client, entry) : { kind: "account" });
    return useMemo(() => JSON.parse(key) as WebxdcSaveLocation, [key]);
}

interface Props {
    appId: string;
}

export function GameAppView({ appId }: Props): JSX.Element | null {
    const client = useMatrixClientContext();
    useGameAppEntries(client); // Re-render when the user's games change.
    useAppSettings(client, appId);
    const entry = findGameApp(client, appId);
    const entryRef = useRef(entry);
    entryRef.current = entry;
    const moves = useGameMoves(client, entry);
    const saves = useGameSaves(client, entry);
    const game = useRef<WebxdcGameControl>(null);
    const [, setMemberships] = useState(0);
    const [problem, setProblem] = useState<GameProblem>();

    const popouts = WebxdcPopoutStore.instance;
    const poppedOut = useSyncExternalStore(
        useCallback((listener: () => void) => popouts.subscribe(listener), [popouts]),
        () => popouts.isPoppedOut(appId),
    );
    const paused = useSyncExternalStore(subscribeToGameRuns, () => isGamePaused(appId));

    useEffect(() => {
        noteGameAppOpen(appId);
        const left = noteGameOnPage(appId, async () => game.current?.flush());
        return () => {
            noteGameAppOpen(null);
            left();
        };
    }, [appId]);

    // Back in the room its file is in: try again.
    useEffect(() => {
        const onMembership = (): void => {
            setProblem(undefined);
            setMemberships((n) => n + 1);
        };
        client.on(RoomEvent.MyMembership, onMembership);
        return () => {
            client.removeListener(RoomEvent.MyMembership, onMembership);
        };
    }, [client]);

    // Removed from Apps on another device: nothing left to show.
    const gone = !entry;
    useEffect(() => {
        if (gone) defaultDispatcher.dispatch({ action: Action.ViewHomePage });
    }, [gone]);

    const name = entry?.name ?? "";
    const app = useMemo<WebxdcGameApp>(() => {
        return {
            id: appId,
            name,
            moves,
            saves,
            load: async () => {
                try {
                    return await loadWithRetries(client, entryRef.current!, () => !entryRef.current);
                } catch (e) {
                    if (e instanceof GameUnavailableError && e.problem !== "download") setProblem(e.problem);
                    throw e;
                }
            },
            onUnkeptMove: (made) => {
                if (entryRef.current) void offerToKeepMoves(client, entryRef.current, made);
            },
            onArchive: (archive) => {
                if (!entryRef.current) return;
                learnFromArchive(client, entryRef.current, archive).catch((e) =>
                    logger.warn("Couldn't update a game app", e),
                );
            },
        };
    }, [client, appId, name, moves, saves]);
    // One stand-in for as long as the page is open: a new one would load the game again.
    const event = useMemo(
        () => (entryRef.current ? standInEvent(client, entryRef.current) : undefined),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [client, appId, gone],
    );

    const onRemove = useCallback(() => {
        void confirmRemoveFromApps(client, appId, name || "this game");
    }, [client, appId, name]);

    if (!entry || !event) return null;

    const onPopOut = (): void => {
        if (poppedOut) popouts.focus(appId);
        else if (!problem && !saveRoomLeft && game.current) game.current.popOut();
        else popOutGameApp(client, entry);
    };
    const popOutLabel = poppedOut ? "Show window" : "Pop out";
    const room = moves.kind === "room" ? moves : entry.origin;
    const roomName = room && isInRoom(client, room.roomId) ? (client.getRoom(room.roomId)?.name ?? null) : null;
    // Its save can't be read or kept without the room it's in.
    const saveRoomLeft = saves.kind === "room" && !isInRoom(client, saves.roomId);

    return (
        <div className="haven_WidgetAppView haven_GameAppView">
            <div className="haven_WidgetAppView_header">
                {entry.icon ? (
                    <img className="haven_GameAppView_icon" src={entry.icon} alt="" />
                ) : (
                    <GameControllerIcon className="haven_GameAppView_icon" />
                )}
                <h1 className="haven_WidgetAppView_title" title={entry.name}>
                    {entry.name}
                </h1>
                <div className="haven_WidgetAppView_headerButtons">
                    <GameSavesMenu client={client} entry={entry} />
                    {!entry.flash && <GameMovesMenu client={client} entry={entry} />}
                    {!problem && !saveRoomLeft && (
                        <AccessibleButton
                            className="haven_WidgetAppView_headerButton"
                            title={popOutLabel}
                            aria-label={popOutLabel}
                            onClick={onPopOut}
                        >
                            <PopOutIcon width="20px" height="20px" />
                        </AccessibleButton>
                    )}
                    <AppPageOptionsMenu
                        roomId={room?.roomId}
                        roomName={roomName}
                        eventId={room?.eventId}
                        onReset={gameDataInUse(client, entry).length ? () => void resetGame(client, entry) : undefined}
                        onRemove={entry.bundled ? undefined : onRemove}
                    />
                </div>
            </div>
            <div className="haven_WidgetAppView_body haven_GameAppView_body">
                {saveRoomLeft ? (
                    <div className="haven_WidgetAppView_unavailable">
                        <h2>You&apos;re not in the room with this game&apos;s save</h2>
                        <p>Your save of {entry.name} is in a room you&apos;re no longer a member of.</p>
                        <div className="haven_WidgetAppView_unavailableButtons">
                            <AccessibleButton
                                kind="primary"
                                onClick={() => void switchGameSaves(client, entry, { kind: "account" })}
                            >
                                Use the save in my account
                            </AccessibleButton>
                        </div>
                    </div>
                ) : problem ? (
                    <Unavailable problem={problem} entry={entry} onRemove={onRemove} />
                ) : paused ? null : (
                    <WebxdcGame key={JSON.stringify([moves, saves])} mxEvent={event} app={app} controlRef={game} />
                )}
            </div>
        </div>
    );
}
