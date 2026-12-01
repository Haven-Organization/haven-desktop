/*
 * Haven - connects a world relay (relay.ts) to the frame of the app it's for.
 *
 * The app says hello to its parent window. If that came from this very frame, on the site the host's
 * config names, and the user agrees, Haven answers that site with one end of a MessageChannel. The
 * rest goes over it, until anything else loads in the frame. The app says hello once it has loaded.
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { type RunningWidgetApp } from "../widgetApps/runningWidget";
import { getConsent, onConsentChange, setConsent, setSkipPublicJoins, skipsPublicJoins } from "./consent";
import { isObject, RelayError } from "./policy";
import { RelayRecord, WorldRelay, type Question } from "./relay";

export const RELAY_API = "software.haven.world_relay";
export const RELAY_VERSION = 1;

/** After this many refusals in a row, questions stop for a while. */
const REFUSALS = 3;
const REFUSED_FOR_MS = 60_000;

/** Requests still being answered, at most. */
const PENDING_MAX = 2500;

/** How long signing out waits for calls to be left. */
const LEAVE_WAIT_MS = 5000;

/** Connecting more often than this doesn't count. */
const HELLO_EVERY_MS = 2000;

interface AppRecord extends RelayRecord {
    refusals: number;
    refusedAt: number;
    open: boolean;
}

/** What each user's app did since Haven was opened, however often it connected. */
const records = new Map<string, AppRecord>();

function recordOf(userId: string, appId: string): AppRecord {
    const key = `${userId}|${appId}`;
    let record = records.get(key);
    if (!record) {
        record = Object.assign(new RelayRecord(), { refusals: 0, refusedAt: 0, open: false });
        records.set(key, record);
    }
    return record;
}

export function relayLog(userId: string, appId: string): RelayRecord["log"] {
    return records.get(`${userId}|${appId}`)?.log ?? [];
}

/** The relays running now. */
const running = new Set<() => void>();

/** Ends every relay, for signing out, and waits a moment for the calls their apps are in to be left. */
export async function stopWorldRelays(): Promise<void> {
    for (const stop of [...running]) stop();
    const left = Promise.all([...records.values()].map((record) => record.callsSettled()));
    await Promise.race([left, new Promise((resolve) => setTimeout(resolve, LEAVE_WAIT_MS))]);
}

/** The app's frame doesn't have the keyboard, or the whole screen, while the user is asked something. */
function takeFocusFrom(iframe: HTMLIFrameElement): void {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    iframe.blur();
}

/** Starts listening for the app's hello. Returns what stops it all. */
export function startWorldRelay(
    client: MatrixClient,
    iframe: HTMLIFrameElement,
    app: RunningWidgetApp,
    appName: string,
): (() => void) | undefined {
    const origin = app.relayOrigin;
    // A popped-out widget's frame is in another window: it can't be told who is speaking there.
    if (!origin || !(iframe instanceof HTMLIFrameElement)) return undefined;

    const userId = client.getSafeUserId();
    let connection: { relay: WorldRelay; port: MessagePort; abort: AbortController } | undefined;
    const record = recordOf(userId, app.appId);
    let asking = false;
    /** The user said "Not now": not asked again until the app is opened again. */
    let declined = false;
    let lastHello = -Infinity;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const stopped = new AbortController();

    const disconnect = (): void => {
        if (!connection) return;
        const { relay, port, abort } = connection;
        connection = undefined;
        abort.abort();
        relay.stop();
        port.close();
    };

    type Asked = Question & { cancelLabel?: string; rememberLabel?: string };
    const ask = (question: Asked, signal: AbortSignal): Promise<boolean | undefined> =>
        // Loaded when needed: it brings dialogs with it, which this file's own place at boot shouldn't.
        import("./RelayQuestion").then(({ askRelayQuestion }) => askRelayQuestion(question, signal));

    const connect = (): void => {
        disconnect();
        const { port1, port2 } = new MessageChannel();
        const abort = new AbortController();
        const post = (message: unknown, transfer?: Transferable[]): void => {
            try {
                port1.postMessage(message, transfer ?? []);
            } catch (e) {
                logger.warn("World relay: couldn't answer", e);
            }
        };
        const relay = new WorldRelay(client, {
            record,
            appName,
            push: (update) => post({ update }),
            skipPublicJoins: {
                get: () => skipsPublicJoins(userId, app.appId),
                set: () => setSkipPublicJoins(userId, app.appId, true),
            },
            ask: async (question) => {
                if (record.refusals >= REFUSALS && Date.now() - record.refusedAt < REFUSED_FOR_MS) return false;
                if (record.open) throw new RelayError("M_LIMIT_EXCEEDED", "Another question is open", 429);
                record.open = true;
                takeFocusFrom(iframe);
                post({ update: { kind: "question" } });
                try {
                    const yes = (await ask(question, abort.signal)) === true;
                    record.refusals = yes ? 0 : record.refusals + 1;
                    if (!yes) record.refusedAt = Date.now();
                    return yes;
                } finally {
                    record.open = false;
                }
            },
        });
        let pending = 0;
        port1.onmessage = (ev: MessageEvent): void => {
            const message: unknown = ev.data;
            if (!isObject(message) || typeof message.id !== "number") return;
            const { id } = message;
            if (pending >= PENDING_MAX) {
                return post({ id, error: { errcode: "M_LIMIT_EXCEEDED", error: "Too many requests", status: 429 } });
            }
            pending++;
            const done = relay.run(message.action, message.params).finally(() => pending--);
            done.then(
                ({ result, transfer }) => post({ id, result: result ?? {} }, transfer),
                (e: unknown) => {
                    const error = e instanceof RelayError ? e : new RelayError("M_UNKNOWN", "Request failed", 500);
                    post({
                        id,
                        error: { errcode: error.errcode, error: error.message, status: error.status },
                    });
                },
            );
        };
        connection = { relay, port: port1, abort };
        iframe.contentWindow?.postMessage({ api: RELAY_API, type: "connected", version: RELAY_VERSION }, origin, [
            port2,
        ]);
    };

    const refuse = (): void => {
        iframe.contentWindow?.postMessage({ api: RELAY_API, type: "refused", version: RELAY_VERSION }, origin);
    };

    const onMessage = async (ev: MessageEvent): Promise<void> => {
        if (ev.source !== iframe.contentWindow || !iframe.contentWindow || ev.origin !== origin) return;
        if (!isObject(ev.data) || ev.data.api !== RELAY_API || ev.data.type !== "hello") return;
        if (ev.data.version !== RELAY_VERSION) return refuse();
        if (asking) return;
        // Too soon: later, as the page may just have been loaded again.
        const wait = lastHello + HELLO_EVERY_MS - Date.now();
        if (wait > 0) {
            clearTimeout(retry);
            retry = setTimeout(() => void onMessage(ev), wait);
            return;
        }
        lastHello = Date.now();
        let consent = getConsent(userId, app.appId, origin);
        if (!consent && declined) return refuse();
        if (!consent) {
            asking = true;
            takeFocusFrom(iframe);
            // So the app knows there's an answer to wait for.
            iframe.contentWindow.postMessage({ api: RELAY_API, type: "asking", version: RELAY_VERSION }, origin);
            try {
                const yes = await ask(
                    {
                        title: `Let ${appName} act as you in worlds?`,
                        message:
                            `${appName} (${new URL(origin).host}) would use your account without signing in:\n\n` +
                            "• see your 3D worlds, who's in them, and your block list\n" +
                            "• chat and join calls in the world you're in, and leave worlds\n" +
                            "• ask you before anything else\n\n" +
                            "It doesn't see your other rooms, direct messages or encryption keys, and never gets your " +
                            "access token. You can turn it off in Settings > Apps.",
                        confirmLabel: "Allow",
                        cancelLabel: "Not now",
                        rememberLabel: "Don't ask again",
                        remember: () => setConsent(userId, app.appId, origin, "denied"),
                        rememberOnCancel: true,
                    },
                    stopped.signal,
                );
                if (stopped.signal.aborted) return;
                consent = yes ? "allowed" : undefined;
                declined = !yes;
                if (yes) setConsent(userId, app.appId, origin, "allowed");
            } finally {
                asking = false;
            }
        }
        if (consent === "allowed") connect();
        else refuse();
    };
    const listener = (ev: MessageEvent): void => void onMessage(ev);

    // Whatever loads in the frame after that isn't what was connected, wherever its port went.
    const onLoad = (): void => {
        if (!connection) return;
        disconnect();
        // Should that be the same page after all, it isn't left waiting: it starts over.
        refuse();
    };
    iframe.addEventListener("load", onLoad);
    window.addEventListener("message", listener);
    const offConsent = onConsentChange(() => {
        if (connection && getConsent(userId, app.appId, origin) !== "allowed") {
            disconnect();
            refuse();
        }
    });
    const stop = (): void => {
        running.delete(stop);
        stopped.abort();
        clearTimeout(retry);
        window.removeEventListener("message", listener);
        iframe.removeEventListener("load", onLoad);
        offConsent();
        disconnect();
    };
    running.add(stop);
    return stop;
}
