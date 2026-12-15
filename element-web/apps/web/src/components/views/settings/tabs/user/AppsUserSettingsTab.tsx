/*
 * Haven apps framework — user settings "Apps" tab.
 *
 * A switch for apps as a whole, then every app the user has (built-in apps, and widgets and games,
 * bundled by the host or added by the user; see apps/framework/registry.ts's getAllApps), each with a
 * switch to hide or show it (apps/framework/appPreferences.ts). Apps with something to configure
 * (HavenApp.SettingsComponent) have a "Settings" button, which swaps this tab's own content to that
 * app's settings page, the same "list -> click through -> back" shape EmojiStickersUserSettingsTab.tsx
 * uses for an individual pack (see PackEditor.tsx). An added app is removed from its settings page.
 *
 * Below are what games keep in the user's account, and the device cache of their files.
 *
 * Turning apps off greys out every row's controls, leaving only the switch to turn them back on.
 */

import React, { type JSX, Suspense, useCallback, useEffect, useState } from "react";
import classNames from "classnames";
import { Form, IconButton, SettingsToggleInput, Tooltip } from "@vector-im/compound-web";
import SettingsIcon from "@vector-im/compound-design-tokens/assets/web/icons/settings-solid";
import DeleteIcon from "@vector-im/compound-design-tokens/assets/web/icons/delete";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { _t } from "../../../../../languageHandler";
import SettingsTab from "../SettingsTab";
import { SettingsSection } from "../../shared/SettingsSection";
import { SettingsSubsection } from "../../shared/SettingsSubsection";
import AccessibleButton from "../../../elements/AccessibleButton";
import ToggleSwitch from "../../../elements/ToggleSwitch";
import { useMatrixClientContext } from "../../../../../contexts/MatrixClientContext";
import { gameAppsEnabled, getAllApps } from "../../../../../../../../../src/apps/framework/registry";
import { type HavenApp } from "../../../../../../../../../src/apps/framework/types";
import {
    setAppHidden,
    setAppsDisabled,
    useAppPreferences,
} from "../../../../../../../../../src/apps/framework/appPreferences";
import {
    findWidgetApp,
    useWidgetAppEntries,
} from "../../../../../../../../../src/apps/framework/widgetApps/widgetApps";
import {
    findGameApp,
    findGameApps,
    gameAppsSynced,
    useGameAppEntries,
} from "../../../../../../../../../src/apps/framework/gameApps/gameApps";
import {
    cachedBytes,
    clearGameFileCache,
    MAX_TOTAL_BYTES,
    pruneGameFileCache,
} from "../../../../../../../../../src/apps/framework/gameApps/gameFileCache";
import { getBundledGames } from "../../../../../../../../../src/apps/framework/bundledApps";
import { withGamePaused } from "../../../../../../../../../src/apps/framework/gameApps/gameRuns";
import { clearStoredGames, type StoredGame } from "../../../../../../../../../src/apps/framework/gameApps/gameStorage";
import { useStoredGames } from "../../../../../../../../../src/apps/framework/gameApps/useStoredGames";
import { askChoice } from "../../../../../../../../../src/apps/framework/components/ChoiceDialog";
import { GameControllerIcon } from "../../../../../../../../../src/apps/framework/gameApps/GameControllerIcon";
import { webxdcSaveSlot } from "../../../../../utils/webxdc";
import { fileSize } from "../../../../../utils/FileUtils";

/** What kind of app a row is, and where an added one came from. */
function appOrigin(client: MatrixClient, app: HavenApp): string {
    const widget = findWidgetApp(client, app.id);
    if (widget) {
        // Haven: one the host gives everyone (bundledApps.ts) is part of this app.
        if (widget.bundled) return "Built in widget";
        const { linked } = widget;
        const room = linked && (client.getRoom(linked.roomId)?.name ?? linked.roomName);
        return room ? `Widget from ${room}` : "Widget";
    }
    const game = findGameApp(client, app.id);
    if (game) {
        const kind = game.flash ? "Flash game" : "Game";
        if (game.bundled) return `Built in ${kind.toLowerCase()}`;
        const { origin } = game;
        const room = origin && (client.getRoom(origin.roomId)?.name ?? origin.roomName);
        return room ? `${kind} from ${room}` : kind;
    }
    return "Built in";
}

function logFailure(what: string): (e: unknown) => void {
    return (e) => logger.warn(`Couldn't ${what}`, e);
}

export default function AppsUserSettingsTab({ initialAppId }: { initialAppId?: string } = {}): JSX.Element {
    const client = useMatrixClientContext();
    // Re-render when the user's apps or their choices about them change.
    useWidgetAppEntries(client);
    useGameAppEntries(client);
    const prefs = useAppPreferences(client);
    const apps = getAllApps();
    // Opened on an app's own settings from its right-click menu (AppContextMenu.tsx).
    const [openAppId, setOpenAppId] = useState<string | null>(initialAppId ?? null);
    const [busy, setBusy] = useState(false);
    const openApp = apps.find((app) => app.id === openAppId);
    if (openApp?.SettingsComponent) {
        const AppSettings = openApp.SettingsComponent;
        return (
            <SettingsTab>
                {/* Combined "Apps: <app name>" heading rather than a separate "Apps" heading here
                    plus the app's own "<app name>" heading further down (SocialSettingsTab.tsx
                    deliberately has none of its own, for exactly this reason) - one heading, with
                    the Back button and the app's own first section sitting right below it instead
                    of a second heading's worth of vertical space away. */}
                <SettingsSection heading={`${_t("settings|apps|title")}: ${openApp.name}`}>
                    <div className="mx_AppsUserSettingsTab_backBar">
                        <AccessibleButton kind="primary_outline" onClick={() => setOpenAppId(null)}>
                            {`← ${_t("action|back")}`}
                        </AccessibleButton>
                    </div>
                    <Suspense fallback={null}>
                        <AppSettings />
                    </Suspense>
                </SettingsSection>
            </SettingsTab>
        );
    }

    const onToggleAll = (enabled: boolean): void => {
        setBusy(true);
        setAppsDisabled(client, !enabled)
            .catch(logFailure("turn apps on or off"))
            .finally(() => setBusy(false));
    };

    return (
        <SettingsTab>
            <SettingsSection heading={_t("settings|apps|title")}>
                <SettingsSubsection formWrap>
                    <Form.Root
                        onSubmit={(evt) => {
                            evt.preventDefault();
                            evt.stopPropagation();
                        }}
                    >
                        <SettingsToggleInput
                            name="haven_apps_enabled"
                            label="Enable apps"
                            helpMessage="Turning this off hides the Apps button and all your apps, including pinned ones. Nothing is removed."
                            checked={!prefs.disabled}
                            onChange={(evt) => onToggleAll(evt.target.checked)}
                            disabled={busy}
                        />
                    </Form.Root>
                    <div
                        className={classNames("mx_AppsUserSettingsTab_appList", {
                            mx_AppsUserSettingsTab_appList_disabled: prefs.disabled,
                        })}
                        aria-disabled={prefs.disabled}
                    >
                        {apps.map((app) => (
                            <AppRow
                                key={app.id}
                                client={client}
                                app={app}
                                shown={!prefs.hidden.includes(app.id)}
                                disabled={prefs.disabled}
                                onOpenSettings={() => setOpenAppId(app.id)}
                            />
                        ))}
                    </div>
                </SettingsSubsection>
                {gameAppsEnabled() && <StoredGamesSubsection client={client} />}
                {gameAppsEnabled() && <GameCacheSubsection client={client} />}
            </SettingsSection>
        </SettingsTab>
    );
}

/** What games keep in the user's account (gameStorage.ts), and clearing it. */
function StoredGamesSubsection({ client }: { client: MatrixClient }): JSX.Element | null {
    const games = useStoredGames(client);
    if (!games.length) return null;
    const total = games.reduce((sum, game) => sum + game.saveBytes + game.movesBytes, 0);
    return (
        <SettingsSubsection
            heading="Game data"
            description={`Saves and moves that games keep in your account, the ones for rooms included: ${fileSize(total)}.`}
        >
            <div className="mx_AppsUserSettingsTab_appList">
                {games.map((game) => (
                    <StoredGameRow key={webxdcSaveSlot(game.saveKey, game.location)} client={client} game={game} />
                ))}
            </div>
        </SettingsSubsection>
    );
}

function StoredGameRow({ client, game }: { client: MatrixClient; game: StoredGame }): JSX.Element {
    const [busy, setBusy] = useState(false);
    const name = game.name ?? "Unknown game";
    const kept: string[] = [];
    if (game.saveBytes) kept.push(game.saveInFile ? "Save in a file" : `Save: ${fileSize(game.saveBytes)}`);
    if (game.location.kind === "room") {
        kept.unshift(`In ${client.getRoom(game.location.roomId)?.name ?? "a room you left"}`);
    }
    if (game.movesBytes) kept.push(`${game.moveCount} moves: ${fileSize(game.movesBytes)}`);

    const onClear = async (): Promise<void> => {
        const choice = await askChoice(`Clear the data of ${name}?`, <p>This can&apos;t be undone.</p>, [
            { id: "all", label: "Delete everything it keeps", kind: "danger" },
            ...(game.saveBytes && game.movesBytes
                ? ([{ id: "moves", label: "Delete its moves only", kind: "danger_outline" }] as const)
                : []),
        ]);
        if (!choice) return;
        setBusy(true);
        const clear = (): Promise<void> => clearStoredGames(client, [game], { save: choice === "all", moves: true });
        // Any of the user's apps playing it would write it back.
        const run = findGameApps(client, game.saveKey).reduce(
            (next, app) => () => withGamePaused(app.id, game.saveKey, next),
            clear,
        );
        await run()
            .catch(logFailure("clear a game's data"))
            .finally(() => setBusy(false));
    };

    return (
        <div className="mx_AppsUserSettingsTab_appRow">
            <div className="mx_AppsUserSettingsTab_appRowLabel">
                {game.icon ? (
                    <img className="mx_AppsUserSettingsTab_avatar" src={game.icon} alt="" />
                ) : (
                    <GameControllerIcon className="mx_AppsUserSettingsTab_avatar" />
                )}
                <div className="mx_AppsUserSettingsTab_appText">
                    <span className="mx_AppsUserSettingsTab_appName">{name}</span>
                    <span className="mx_AppsUserSettingsTab_appOrigin">{kept.join(", ")}</span>
                </div>
            </div>
            <Tooltip label={`Clear the data of ${name}`}>
                <IconButton
                    destructive
                    aria-label={`Clear the data of ${name}`}
                    onClick={() => void onClear()}
                    disabled={busy}
                >
                    <DeleteIcon />
                </IconButton>
            </Tooltip>
        </div>
    );
}

/** The device cache of game apps' files (gameFileCache.ts): how much it holds, and emptying it. */
function GameCacheSubsection({ client }: { client: MatrixClient }): JSX.Element {
    const games = useGameAppEntries(client);
    const [bytes, setBytes] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);

    const refresh = useCallback((): void => {
        cachedBytes().then(setBytes, (e) => {
            logger.warn("Couldn't read the game file cache", e);
            setBytes(null);
        });
    }, []);

    // Drops files of games removed on other devices first. Only once the list of games has been
    // synced at all, so an unsynced (empty) list doesn't empty the cache.
    const synced = gameAppsSynced(client);
    useEffect(() => {
        const prune = synced
            ? pruneGameFileCache([...games, ...getBundledGames()].map((g) => g.id))
            : Promise.resolve();
        prune.catch(logFailure("tidy the game file cache")).finally(refresh);
    }, [synced, games, refresh]);

    const onClear = (): void => {
        setBusy(true);
        clearGameFileCache()
            .catch(logFailure("clear the game file cache"))
            .finally(() => {
                setBusy(false);
                refresh();
            });
    };

    return (
        <SettingsSubsection
            heading="Game cache"
            description={
                "Games in your apps are kept on this device so they open without downloading again. " +
                "The games played longest ago make room for new ones."
            }
        >
            <div className="mx_AppsUserSettingsTab_cacheRow">
                <span>
                    {bytes === null
                        ? "Not available on this device"
                        : `${fileSize(bytes)} of ${fileSize(MAX_TOTAL_BYTES)} used`}
                </span>
                <Tooltip label="Clear the game cache">
                    <IconButton
                        destructive
                        aria-label="Clear the game cache"
                        onClick={onClear}
                        disabled={busy || !bytes}
                    >
                        <DeleteIcon />
                    </IconButton>
                </Tooltip>
            </div>
        </SettingsSubsection>
    );
}

interface AppRowProps {
    client: MatrixClient;
    app: HavenApp;
    /** Whether the user shows this app (not hidden). */
    shown: boolean;
    /** Whether apps are turned off altogether, which greys out every control. */
    disabled: boolean;
    onOpenSettings: () => void;
}

function AppRow({ client, app, shown, disabled, onOpenSettings }: AppRowProps): JSX.Element {
    const [busy, setBusy] = useState(false);
    const origin = appOrigin(client, app);

    const onToggle = (show: boolean): void => {
        setBusy(true);
        setAppHidden(client, app.id, !show)
            .catch(logFailure("show or hide an app"))
            .finally(() => setBusy(false));
    };

    return (
        <div className="mx_AppsUserSettingsTab_appRow">
            <div className="mx_AppsUserSettingsTab_appRowLabel">
                {app.image ? (
                    <img className="mx_AppsUserSettingsTab_avatar" src={app.image} alt="" />
                ) : (
                    <app.Icon className="mx_AppsUserSettingsTab_avatar" />
                )}
                <div className="mx_AppsUserSettingsTab_appText">
                    <span className="mx_AppsUserSettingsTab_appName">{app.name}</span>
                    <span className="mx_AppsUserSettingsTab_appOrigin">{origin}</span>
                </div>
            </div>
            {app.SettingsComponent && (
                <Tooltip label={`${app.name} ${_t("common|settings").toLowerCase()}`}>
                    <IconButton
                        aria-label={`${app.name} ${_t("common|settings").toLowerCase()}`}
                        onClick={onOpenSettings}
                        disabled={disabled}
                    >
                        <SettingsIcon />
                    </IconButton>
                </Tooltip>
            )}
            <ToggleSwitch checked={shown} onChange={onToggle} disabled={disabled || busy} title={`Show ${app.name}`} />
        </div>
    );
}
