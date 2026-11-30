/*
 * Haven apps framework - a game app's page in Settings > Apps: where its moves are kept, what it
 * keeps in the user's account, resetting it, and removing it.
 */

import React, { type JSX, useState } from "react";

import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { SettingsSubsection } from "../../../../element-web/apps/web/src/components/views/settings/shared/SettingsSubsection";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { fileSize } from "../../../../element-web/apps/web/src/utils/FileUtils";
import { useAppSettings } from "../appSettings";
import { RemoveAppSubsection } from "../components/RemoveAppSubsection";
import { findGameApp, useGameAppEntries } from "./gameApps";
import { GameMovesMenu } from "./GameMovesMenu";
import { GameSavesMenu } from "./GameSavesMenu";
import { useStoredGames } from "./useStoredGames";
import { gameDataInUse, resetGame } from "./manageGame";

export function GameAppSettings({ appId }: { appId: string }): JSX.Element | null {
    const client = useMatrixClientContext();
    useGameAppEntries(client);
    useAppSettings(client, appId);
    useStoredGames(client);
    const [busy, setBusy] = useState(false);
    const entry = findGameApp(client, appId);
    if (!entry) return null;

    const stored = gameDataInUse(client, entry);
    const kept: string[] = [];
    for (const game of stored) {
        if (game.saveBytes) kept.push(`Save: ${game.saveInFile ? "in a file" : fileSize(game.saveBytes)}`);
        if (game.movesBytes) kept.push(`Moves: ${fileSize(game.movesBytes)}`);
    }

    return (
        <>
            <SettingsSubsection
                heading="Save"
                description={
                    "Where your progress is kept: in your account, or apart from it in your account data for a room. " +
                    "Only you can see it, either way."
                }
            >
                <GameSavesMenu client={client} entry={entry} />
            </SettingsSubsection>
            {!entry.flash && (
                <SettingsSubsection
                    heading="Moves"
                    description={
                        "Where the game's moves are kept. In a room, other people there can play too. " +
                        "In your account or not kept at all, the game is single player."
                    }
                >
                    <GameMovesMenu client={client} entry={entry} />
                </SettingsSubsection>
            )}
            <SettingsSubsection heading="Stored data" description="What this game keeps where it's set to now.">
                <div className="mx_AppsUserSettingsTab_cacheRow">
                    <span>{kept.length ? kept.join(", ") : "Nothing"}</span>
                    <AccessibleButton
                        kind="danger_outline"
                        disabled={busy || !stored.length}
                        onClick={() => {
                            setBusy(true);
                            void resetGame(client, entry).finally(() => setBusy(false));
                        }}
                    >
                        Reset game
                    </AccessibleButton>
                </div>
            </SettingsSubsection>
            {!entry.bundled && <RemoveAppSubsection client={client} appId={appId} name={entry.name} />}
        </>
    );
}
