// @vitest-environment happy-dom
// Haven: the pop-out page answers the service worker, so media there loads with the access token
// straight away rather than after the service worker gives up asking.
import { describe, expect, it, vi } from "vitest";

import { answerServiceWorkerUserInfo } from "./serviceWorkerUserInfo";

function makeWindow(): { win: Window; serviceWorker: EventTarget & { startMessages: ReturnType<typeof vi.fn> } } {
    const serviceWorker = Object.assign(new EventTarget(), { startMessages: vi.fn() });
    const storage = new Map([
        ["mx_user_id", "@me:example.org"],
        ["mx_device_id", "DEVICE"],
        ["mx_hs_url", "https://hs.example.org"],
    ]);
    const win = {
        navigator: { serviceWorker },
        localStorage: { getItem: (key: string) => storage.get(key) ?? null },
    } as unknown as Window;
    return { win, serviceWorker };
}

function ask(serviceWorker: EventTarget, data: unknown): ReturnType<typeof vi.fn> {
    const source = { postMessage: vi.fn() };
    const event = new MessageEvent("message", { data });
    Object.defineProperty(event, "source", { value: source });
    serviceWorker.dispatchEvent(event);
    return source.postMessage;
}

describe("answerServiceWorkerUserInfo", () => {
    it("answers with the signed-in session's IDs and homeserver", () => {
        const { win, serviceWorker } = makeWindow();
        answerServiceWorkerUserInfo(win);
        expect(serviceWorker.startMessages).toHaveBeenCalled();

        expect(ask(serviceWorker, { type: "userinfo", responseKey: "abc" })).toHaveBeenCalledWith({
            responseKey: "abc",
            userId: "@me:example.org",
            deviceId: "DEVICE",
            homeserver: "https://hs.example.org",
        });
    });

    it("ignores other messages, and stops when asked to", () => {
        const { win, serviceWorker } = makeWindow();
        const stop = answerServiceWorkerUserInfo(win);
        expect(ask(serviceWorker, { type: "other", responseKey: "abc" })).not.toHaveBeenCalled();
        stop();
        expect(ask(serviceWorker, { type: "userinfo", responseKey: "abc" })).not.toHaveBeenCalled();
    });

    it("does nothing without a service worker", () => {
        const win = { navigator: {} } as unknown as Window;
        expect(() => answerServiceWorkerUserInfo(win)()).not.toThrow();
    });
});
