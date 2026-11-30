/*
 * Haven apps framework - "Disable App" for the apps that can't be removed (built in, or bundled by
 * the host), with its confirmation. It's the same choice as an app's switch in Settings > Apps.
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import Modal from "../../../element-web/apps/web/src/Modal";
import QuestionDialog from "../../../element-web/apps/web/src/components/views/dialogs/QuestionDialog";
import ErrorDialog from "../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import { setAppHidden } from "./appPreferences";

/**
 * Asks the user to confirm disabling an app, then disables it. Resolves to whether it was disabled.
 * Shows an error dialog itself if disabling it fails.
 */
export async function confirmDisableApp(client: MatrixClient, appId: string, appName: string): Promise<boolean> {
    const { finished } = Modal.createDialog(QuestionDialog, {
        title: `Disable ${appName}?`,
        description: `You can re-enable "${appName}" from App Settings.`,
        button: "Disable",
        danger: true,
    });
    const [confirmed] = await finished;
    if (!confirmed) return false;
    try {
        await setAppHidden(client, appId, true);
        return true;
    } catch (e) {
        logger.error("Couldn't disable an app", e);
        Modal.createDialog(ErrorDialog, {
            title: "Couldn't disable the app",
            description: "Check your connection and try again.",
        });
        return false;
    }
}
