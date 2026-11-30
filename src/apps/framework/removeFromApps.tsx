/*
 * Haven apps framework - "Remove from Apps" for the apps a user added (widgets and webxdc or Flash
 * games), with the confirmation every way of removing one goes through: its card or widget, the
 * space bar's right-click menu, an app page's "..." menu, and its page in Settings > Apps.
 *
 * A game's saves and moves stay in the user's account unless they say otherwise, so adding it again
 * brings them back.
 */

import React, { type JSX, useState } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import Modal from "../../../element-web/apps/web/src/Modal";
import QuestionDialog from "../../../element-web/apps/web/src/components/views/dialogs/QuestionDialog";
import ErrorDialog from "../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import StyledCheckbox from "../../../element-web/apps/web/src/components/views/elements/StyledCheckbox";
import { getWidgetAppEntries, removeWidgetApp, type WidgetAppEntry } from "./widgetApps/widgetApps";
import { gameSaveKey, getGameAppEntries, removeGameApp, type GameAppEntry } from "./gameApps/gameApps";
import { withGamePaused } from "./gameApps/gameRuns";
import { clearStoredGames, storedGame } from "./gameApps/gameStorage";

const findWidget = (client: MatrixClient, appId: string): WidgetAppEntry | undefined =>
    getWidgetAppEntries(client).find((e) => e.id === appId);
const findGame = (client: MatrixClient, appId: string): GameAppEntry | undefined =>
    getGameAppEntries(client).find((e) => e.id === appId);

/** What kind of added app `appId` is, or undefined for one that can't be removed (built in or bundled). */
export function getRemovableAppKind(client: MatrixClient, appId: string): "widget" | "game" | undefined {
    if (findWidget(client, appId)) return "widget";
    if (findGame(client, appId)) return "game";
    return undefined;
}

/** Where an added app came from, for the confirmation: the name of its room. */
function originRoomName(client: MatrixClient, roomId: string, savedName: string | undefined): string {
    return client.getRoom(roomId)?.name || savedName || "its room";
}

/** The confirmation's text for removing `appId`, or undefined if it isn't an added app. */
export function removeFromAppsDescription(client: MatrixClient, appId: string, appName: string): string | undefined {
    const widget = findWidget(client, appId);
    if (widget) {
        if (!widget.linked) return `"${appName}" will be removed from your apps.`;
        const room = originRoomName(client, widget.linked.roomId, widget.linked.roomName);
        return `You can add "${appName}" to your apps again from ${room}'s extensions, if it's still there.`;
    }
    const game = findGame(client, appId);
    if (game) {
        if (!game.origin) return `"${appName}" will be removed from your apps.`;
        const room = originRoomName(client, game.origin.roomId, game.origin.roomName);
        return (
            `You can add "${appName}" to your apps again from the message it was shared in, in ${room}, ` +
            "if it's still there."
        );
    }
    return undefined;
}

function Description({
    text,
    onClearData,
}: {
    text: string;
    /** Called as the user says whether to clear the game's data too. Undefined when there's none. */
    onClearData?: (clear: boolean) => void;
}): JSX.Element {
    const [clear, setClear] = useState(false);
    return (
        <>
            <p>{text}</p>
            {onClearData && (
                <StyledCheckbox
                    checked={clear}
                    onChange={(ev) => {
                        setClear(ev.target.checked);
                        onClearData(ev.target.checked);
                    }}
                >
                    Also delete its saves and moves from my account
                </StyledCheckbox>
            )}
        </>
    );
}

/**
 * Asks the user to confirm removing an added app, then removes it. Resolves to whether it was
 * removed. Shows an error dialog itself if removing it fails.
 */
export async function confirmRemoveFromApps(client: MatrixClient, appId: string, appName: string): Promise<boolean> {
    const text = removeFromAppsDescription(client, appId, appName);
    if (!text) return false;
    const game = findGame(client, appId);
    const saveKey = game && gameSaveKey(client, game);
    const hasData = !!saveKey && storedGame(client, saveKey).length > 0;
    let clearData = false;
    const { finished } = Modal.createDialog(QuestionDialog, {
        title: `Remove ${appName} from Apps?`,
        description: <Description text={text} onClearData={hasData ? (clear) => (clearData = clear) : undefined} />,
        button: "Remove",
        danger: true,
    });
    const [confirmed] = await finished;
    if (!confirmed) return false;
    try {
        if (game) {
            await withGamePaused(appId, saveKey, async () => {
                if (clearData && saveKey) {
                    await clearStoredGames(client, storedGame(client, saveKey), { save: true, moves: true });
                }
                await removeGameApp(client, appId);
            });
        } else {
            await removeWidgetApp(client, appId);
        }
        return true;
    } catch (e) {
        logger.error("Couldn't remove an app from Apps", e);
        Modal.createDialog(ErrorDialog, {
            title: "Couldn't remove it from Apps",
            description: "Check your connection and try again.",
        });
        return false;
    }
}
