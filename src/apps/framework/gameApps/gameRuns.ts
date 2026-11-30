/*
 * Haven apps framework - the game app running now, on its page or in its own window, and stopping it
 * while what it keeps is moved or cleared: a game left running would write its own copy back.
 */

import { WebxdcPopoutStore } from "../../../../element-web/apps/web/src/utils/WebxdcPopoutStore";
import { WebxdcSession } from "../../../../element-web/apps/web/src/utils/WebxdcSession";

/** The game playing on its page, and its handover of what it hasn't saved. */
let onPage: { appId: string; flush: () => Promise<unknown> } | undefined;
const paused = new Set<string>();
const listeners = new Set<() => void>();

const emit = (): void => {
    for (const listener of [...listeners]) listener();
};

/** Says which game is on its page. Returns what to call when it no longer is. */
export function noteGameOnPage(appId: string, flush: () => Promise<unknown>): () => void {
    const run = { appId, flush };
    onPage = run;
    return () => {
        if (onPage === run) onPage = undefined;
    };
}

export function subscribeToGameRuns(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Whether the game's page should have it stopped for now. */
export function isGamePaused(appId: string): boolean {
    return paused.has(appId);
}

/** Runs `change` with the game saved and stopped, and starts it again after if its page is open. */
export async function withGamePaused<T>(
    appId: string,
    saveKey: string | undefined,
    change: () => Promise<T>,
): Promise<T> {
    if (onPage?.appId === appId) await onPage.flush();
    await WebxdcPopoutStore.instance.bringBack(appId);
    paused.add(appId);
    emit();
    try {
        if (saveKey) await WebxdcSession.whenSaved(saveKey);
        return await change();
    } finally {
        paused.delete(appId);
        emit();
    }
}
