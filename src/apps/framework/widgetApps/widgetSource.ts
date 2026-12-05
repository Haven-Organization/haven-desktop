/*
 * Haven - the widget API connection of a widget takes messages from that widget's own frame, and
 * frames inside it, only. The widget API library takes them from any window that names the widget's
 * id, so that one widget could act as another.
 */

import { type ClientWidgetApi } from "matrix-widget-api";

type Transport = { handleMessage?: (ev: MessageEvent) => void };

function isWithin(source: MessageEventSource | null, frame: Window): boolean {
    let current = source as Window | null;
    try {
        // Up to the top window, which is its own parent.
        for (let depth = 0; current && depth < 16; depth++) {
            if (current === frame) return true;
            if (current === current.parent) return false;
            current = current.parent;
        }
    } catch {
        // Not a window, or not one there any more.
    }
    return false;
}

/**
 * With ownFrameOnly, frames inside the widget's are left out too: for a widget allowed more without
 * asking (bridgeWidgetCapabilities.ts), so nothing it shows in a frame gets that.
 *
 * Must be called right after the connection is made. Returns what stops it. A popped-out widget's
 * frame isn't in this window: its messages are handed over by WidgetPopoutStore, which knows whose
 * they are.
 */
export function bindWidgetSource(
    widgetApi: ClientWidgetApi,
    iframe: HTMLIFrameElement | null,
    { ownFrameOnly = false }: { ownFrameOnly?: boolean } = {},
): () => void {
    const { handleMessage } = (widgetApi?.transport ?? {}) as Transport;
    const frame = iframe?.contentWindow;
    if (!handleMessage || !frame) return () => {};
    window.removeEventListener("message", handleMessage);
    if (!(iframe instanceof HTMLIFrameElement)) return () => {};
    const listener = (ev: MessageEvent): void => {
        if (ownFrameOnly ? ev.source === frame : isWithin(ev.source, frame)) handleMessage(ev);
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
}
