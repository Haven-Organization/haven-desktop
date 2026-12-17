// @vitest-environment happy-dom
// Haven: the sealed bridge widgets - who gets a connection, and what goes through it.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ClientWidgetApi } from "matrix-widget-api";

import {
    connectSealedWidget,
    isSealedWidgetPage,
    sealedFrameUrl,
    sealedWidgetPage,
    SEALED_SANDBOX,
} from "./sealedWidget";
import { clearSealedWidgetStorage } from "./sealedWidgetStorage";

const USER = "@alice:example.org";

/** Enough of a MessagePort to see what's sent and send something back. */
function fakePort(): MessagePort & { sent: any[]; say(data: unknown): void } {
    const port: any = { sent: [], postMessage: (m: unknown) => port.sent.push(m), close: vi.fn() };
    port.say = (data: unknown): void => port.onmessage?.({ data });
    return port;
}

describe("sealed widget addresses", () => {
    it("never allow the frame Haven's origin", () => {
        expect(SEALED_SANDBOX).not.toContain("allow-same-origin");
    });

    it("are any of the bridge widgets' files on Haven's own address", () => {
        expect(isSealedWidgetPage(sealedWidgetPage("nostr"))).toBe(true);
        expect(isSealedWidgetPage(`${sealedWidgetPage("nostr")}?a#b`)).toBe(true);
        expect(isSealedWidgetPage("x/../bridge-widgets/nostr/index.html")).toBe(true);
        expect(isSealedWidgetPage("https://example.org/bridge-widgets/nostr/index.html")).toBe(false);
        expect(isSealedWidgetPage("haven-widget://nostr/index.html")).toBe(false);
        expect(isSealedWidgetPage(undefined)).toBe(false);
    });

    it("keep everything after the #, with a new key each time", () => {
        const url = sealedFrameUrl("https://haven.example/p.html#user=%40a%3Ab", { widgetId: "w&x" });
        const [page, hash] = url.split("#");
        expect(page).toBe("https://haven.example/p.html");
        const params = new URLSearchParams(hash);
        expect(Object.fromEntries(params)).toMatchObject({
            user: "@a:b",
            widgetId: "w&x",
            host: window.location.origin,
        });
        expect(params.get("key")).toHaveLength(32);
        expect(sealedFrameUrl("https://haven.example/p.html", {})).not.toContain(params.get("key"));
    });
});

describe("connectSealedWidget", () => {
    const handleMessage = vi.fn();
    let api: any;
    let frame: any;
    let key: string;
    let stop: () => void;

    const ready = (port: MessagePort, message: object = {}): void =>
        frame.onWidgetMessage({ type: "haven.widget.ready", key, page: "p1", ...message }, [port]);
    const started = (port: { sent: any[] }): Promise<any> =>
        vi.waitFor(() => {
            expect(port.sent).toHaveLength(1);
            return port.sent[0];
        });

    beforeEach(async () => {
        await clearSealedWidgetStorage(USER);
        handleMessage.mockClear();
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response(JSON.stringify({ bridges: [], sealed_only: true }))),
        );
        api = { transport: { handleMessage }, contentLoadedActionSent: true };
        frame = { src: sealedFrameUrl(`${sealedWidgetPage("nostr")}#user=a`, {}) };
        key = new URLSearchParams(frame.src.split("#")[1]).get("key")!;
        stop = connectSealedWidget(api as ClientWidgetApi, frame, { name: "nostr", userId: USER });
    });

    afterEach(() => {
        stop();
        vi.unstubAllGlobals();
    });

    it("starts the widget with its config and what it kept", async () => {
        const port = fakePort();
        ready(port);
        expect(await started(port)).toEqual({
            type: "haven.widget.start",
            config: { bridges: [], sealed_only: true },
            local: {},
            session: {},
            keys: {},
        });
        expect(api.contentLoadedActionSent).toBe(false);
    });

    it("answers only a page with the frame's key", async () => {
        const port = fakePort();
        ready(port, { key: "other" });
        ready(port, { key: undefined });
        ready(port, { type: "other" });
        ready(port, { page: undefined });
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(port.sent).toEqual([]);
        expect(fetch).not.toHaveBeenCalled();
    });

    it("carries the widget API both ways on the port", async () => {
        const port = fakePort();
        ready(port);
        await started(port);
        port.say({ api: "fromWidget" });
        expect(handleMessage).toHaveBeenCalledWith({ data: { api: "fromWidget" } });
        api.transport.transportWindow.postMessage({ api: "toWidget" }, "*");
        expect(port.sent[1]).toEqual({ api: "toWidget" });
    });

    it("answers a page once, and one that loaded again with what was kept since", async () => {
        const [first, repeat, again] = [fakePort(), fakePort(), fakePort()];
        ready(first);
        ready(repeat);
        await started(first);
        first.say({ type: "haven.widget.store", area: "local", name: "a", value: "1" });
        ready(again, { page: "p2" });

        expect((await started(again)).local).toEqual({ a: "1" });
        expect(repeat.sent).toEqual([]);
        expect(first.close).toHaveBeenCalled();
        first.say({ api: "fromWidget" });
        expect(handleMessage).not.toHaveBeenCalled();
    });

    it("says when something couldn't be kept, and keeps it out of the widget API", async () => {
        const port = fakePort();
        ready(port);
        await started(port);
        port.say({ type: "haven.widget.store", area: "local", name: "a", value: 5 });
        await vi.waitFor(() =>
            expect(port.sent[1]).toEqual({ type: "haven.widget.store_failed", area: "local", name: "a" }),
        );
        expect(handleMessage).not.toHaveBeenCalled();
    });

    it("hears nothing once stopped", async () => {
        const port = fakePort();
        stop();
        expect(frame.onWidgetMessage).toBeUndefined();
        expect(() => api.transport.transportWindow.postMessage({})).not.toThrow();
        expect(port.sent).toEqual([]);
    });

    it("takes messages only from its own frame", async () => {
        const iframe = document.createElement("iframe");
        iframe.src = frame.src;
        const source = { postMessage: vi.fn() };
        Object.defineProperty(iframe, "contentWindow", { value: source });
        const stopFrame = connectSealedWidget(api, iframe, { name: "nostr", userId: USER });
        const send = (from: unknown, port: MessagePort): void =>
            void window.dispatchEvent(
                Object.assign(new Event("message"), {
                    data: { type: "haven.widget.ready", key, page: "p1" },
                    source: from,
                    ports: [port],
                }),
            );
        const [other, own] = [fakePort(), fakePort()];
        send(window, other);
        send(source, own);
        await started(own);
        expect(other.sent).toEqual([]);
        expect(source.postMessage).not.toHaveBeenCalled();
        stopFrame();
    });
});
