/*
 * Haven apps framework - the Fediverse, Bluesky and Nostr widgets in the web app, run from Haven's
 * own files (bridge-widgets/) in a sealed frame: no allow-same-origin, so the page has an origin of
 * its own ("null") and can't reach Haven's storage or session. The desktop app doesn't need this:
 * it serves them from an origin of their own (haven-widget://).
 *
 * Every sealed page's origin is "null", so if the frame is ever taken to another page, neither its
 * origin nor its window tells it apart from the widget. So Haven never posts to the frame's window.
 * The widget's page is given a random key after the "#" in its address, and with that asks for a
 * connection, sending one end of a MessageChannel:
 *
 *   widget -> window  { type: "haven.widget.ready", key, page } and a port, repeated until answered.
 *                     `page` is random for each load of the page.
 *   Haven  -> port    { type: "haven.widget.start", config, local, session, keys }
 *
 * Everything after that goes through the port, which only that page has: the widget API's messages
 * both ways, and
 *
 *   widget -> port    { type: "haven.widget.store", area, name, value } (null deletes)
 *   Haven  -> port    { type: "haven.widget.store_failed", area, name }
 */

import { type ClientWidgetApi } from "matrix-widget-api";
import { logger } from "matrix-js-sdk/src/logger";
import { secureRandomString } from "matrix-js-sdk/src/randomstring";

import { SealedWidgetStorage } from "./sealedWidgetStorage";

/** Never add allow-same-origin: the page is on Haven's own address, so it could reach the session. */
export const SEALED_SANDBOX = "allow-forms allow-popups allow-popups-to-escape-sandbox allow-scripts allow-downloads";

const FOLDER = "bridge-widgets/";

/** The address of a file of a bridge widget built into Haven. */
function widgetFile(name: string, file: string): string {
    return new URL(`${FOLDER}${name}/${file}`, window.location.href).href;
}

export function sealedWidgetPage(name: string): string {
    return widgetFile(name, "index.html");
}

/** Whether an address is one of the bridge widgets' files, which only ever run sealed. */
export function isSealedWidgetPage(address: unknown): boolean {
    if (typeof address !== "string") return false;
    try {
        const url = new URL(address, window.location.href);
        const folder = new URL(FOLDER, window.location.href);
        return url.origin === folder.origin && url.pathname.startsWith(folder.pathname);
    } catch {
        return false;
    }
}

/**
 * The address for a new frame: the widget's, with what Element would put in its query, where to
 * find Haven, and the frame's key. All after the "#", so none of it is sent to the server.
 */
export function sealedFrameUrl(templated: string, params: Record<string, string>): string {
    const [page, hash = ""] = templated.split("#", 2);
    const added = new URLSearchParams({ ...params, host: window.location.origin, key: secureRandomString(32) });
    return `${page}#${hash ? `${hash}&` : ""}${added}`;
}

/** The parts of the widget API's connection (PostmessageTransport) that are replaced here. */
interface Transport {
    handleMessage?: (ev: MessageEvent) => void;
    transportWindow?: unknown;
}

/** A popped-out widget's stand-in for its frame, which is in another window (WidgetPopoutStore.ts). */
interface RelayedFrame {
    src: string;
    onWidgetMessage?: (data: unknown, ports: readonly MessagePort[]) => void;
}

async function loadConfig(name: string): Promise<unknown> {
    try {
        const response = await fetch(widgetFile(name, "config.json"), { cache: "no-cache" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
    } catch (e) {
        logger.warn(`Couldn't load the ${name} widget's config.json`, e);
        return {};
    }
}

/**
 * Connects a sealed widget to its widget API connection, which must have just been made. Returns
 * what ends it.
 */
export function connectSealedWidget(
    widgetApi: ClientWidgetApi,
    frame: HTMLIFrameElement | RelayedFrame,
    { name, userId }: { name: string; userId: string },
): () => void {
    const transport = widgetApi.transport as unknown as Transport;
    const { handleMessage } = transport;
    const key = new URLSearchParams(frame.src.split("#", 2)[1]).get("key");
    const storage = new SealedWidgetStorage(userId, name);
    let port: MessagePort | undefined;
    let currentPage: string | undefined;

    const onPortMessage = (from: MessagePort, ev: MessageEvent): void => {
        if (from !== port) return;
        const message = ev.data as { type?: unknown; area?: unknown; name?: unknown; value?: unknown } | null;
        if (message?.type === "haven.widget.store") {
            storage.store(message.area, message.name, message.value).catch((e) => {
                logger.warn(`Couldn't keep something for the ${name} widget: ${(e as Error)?.message}`);
                from.postMessage({ type: "haven.widget.store_failed", area: message.area, name: message.name });
            });
            return;
        }
        handleMessage?.(ev);
    };

    const start = async (to: MessagePort): Promise<void> => {
        const [config, data] = await Promise.all([loadConfig(name), storage.load()]);
        if (to !== port) return;
        // A page that loaded again says so again: the library takes it once for each load.
        (widgetApi as unknown as { contentLoadedActionSent: boolean }).contentLoadedActionSent = false;
        to.onmessage = (ev): void => onPortMessage(to, ev);
        to.postMessage({ type: "haven.widget.start", config, ...data });
    };

    const onWidgetMessage = (data: unknown, ports: readonly MessagePort[]): void => {
        const message = data as { type?: unknown; key?: unknown; page?: unknown } | null;
        const [offered] = ports;
        if (!offered || !key || message?.type !== "haven.widget.ready" || message.key !== key) return;
        // Asked again before the answer reached it.
        if (typeof message.page !== "string" || message.page === currentPage) return;
        currentPage = message.page;
        port?.close();
        port = offered;
        void start(offered);
    };

    // The library listens to the whole window, and posts to the frame's: it gets the port instead.
    if (handleMessage) window.removeEventListener("message", handleMessage);
    transport.transportWindow = { postMessage: (message: unknown): void => port?.postMessage(message) };

    let stopListening: () => void;
    if (frame instanceof HTMLIFrameElement) {
        const listener = (ev: MessageEvent): void => {
            if (ev.source && ev.source === frame.contentWindow) onWidgetMessage(ev.data, ev.ports);
        };
        window.addEventListener("message", listener);
        stopListening = (): void => window.removeEventListener("message", listener);
    } else {
        frame.onWidgetMessage = onWidgetMessage;
        stopListening = (): void => void delete frame.onWidgetMessage;
    }
    return () => {
        stopListening();
        port?.close();
        port = undefined;
    };
}
