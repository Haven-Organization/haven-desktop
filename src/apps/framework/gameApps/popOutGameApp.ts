/*
 * Haven apps framework - pops a game app out into its own window from outside its page, such as
 * its right-click menu in the space bar.
 *
 * The same pop-out as the one on the game's card (WebxdcPopoutStore.ts): the window opens straight
 * from the click, and the game is fetched while it does. A game playing on its page pops out from
 * there instead (GameAppView.tsx), handing over what it hasn't saved.
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { webxdcSandbox } from "../../../../element-web/apps/web/src/utils/webxdc";
import { WebxdcPopoutStore } from "../../../../element-web/apps/web/src/utils/WebxdcPopoutStore";
import { showPopoutRefusedDialog } from "../widgetPopout/WidgetPoppedOut";
import { gameAppHomeAction, gameMoves, gameSaves, type GameAppEntry } from "./gameApps";
import { offerToKeepMoves } from "./manageGame";
import { isInRoom, loadGameFile, readGameFile } from "./gameSource";

/** Pops the game out. Must be called from a click, or popup blockers refuse the window. */
export function popOutGameApp(client: MatrixClient, entry: GameAppEntry): void {
    const saves = gameSaves(client, entry);
    // Not in the room its save is in any more: the game's page says so.
    if (saves.kind === "room" && !isInRoom(client, saves.roomId)) {
        defaultDispatcher.dispatch({ action: gameAppHomeAction(entry.id) });
        return;
    }
    const archive = loadGameFile(client, entry)
        .then((file) => readGameFile(entry, file))
        .catch((e) => {
            logger.warn("Couldn't open a game app's game", e);
            // The game's page says what's wrong.
            defaultDispatcher.dispatch({ action: gameAppHomeAction(entry.id) });
            return undefined;
        });
    const opened = WebxdcPopoutStore.instance.popOut({
        client,
        key: entry.id,
        moves: gameMoves(client, entry),
        saves,
        onUnkeptMove: (made) => void offerToKeepMoves(client, entry, made),
        archive,
        sandbox: ({ saveKey }) => webxdcSandbox(saveKey),
        name: entry.name,
        onFailed: showPopoutRefusedDialog,
        onProblem: (problem) => logger.warn("A popped-out game app stopped", problem),
    });
    if (!opened) showPopoutRefusedDialog();
}
