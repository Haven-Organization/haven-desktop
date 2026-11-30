// @vitest-environment happy-dom
// Haven: who can connect to a world relay.
import { EventEmitter } from "events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

const { ask } = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("./RelayQuestion", () => ({ askRelayQuestion: ask }));

import { getConsent, setConsent } from "./consent";
import { RELAY_API, startWorldRelay } from "./host";

const ME = "@me:example.org";
const SITE = "https://buzzar.example";
const app = { appId: "bundled:buzzar", roomId: null, bundled: true as const, relayOrigin: SITE };
const hello = { api: RELAY_API, type: "hello", version: 1 };

describe("world relay host", () => {
    let iframe: HTMLIFrameElement;
    let frameWindow: { postMessage: ReturnType<typeof vi.fn> };
    let stop: (() => void) | undefined;

    const send = async (data: unknown, origin = SITE, source: unknown = frameWindow): Promise<void> => {
        const ev = new Event("message");
        Object.assign(ev, { data, origin, source });
        window.dispatchEvent(ev);
        await new Promise((resolve) => setTimeout(resolve, 20));
    };
    const answers = (): unknown[] => frameWindow.postMessage.mock.calls.map(([message]) => message.type);

    beforeEach(() => {
        localStorage.clear();
        ask.mockReset().mockResolvedValue(true);
        frameWindow = { postMessage: vi.fn() };
        iframe = document.createElement("iframe");
        Object.defineProperty(iframe, "contentWindow", { value: frameWindow });
        const client = Object.assign(new EventEmitter(), {
            getSafeUserId: () => ME,
        }) as unknown as MatrixClient;
        stop = startWorldRelay(client, iframe, app, "Buzzar");
    });
    afterEach(() => {
        stop?.();
        vi.restoreAllMocks();
    });

    it("is only for apps the host's config says, in a frame of this window", () => {
        const client = {} as MatrixClient;
        expect(startWorldRelay(client, iframe, { appId: "x", roomId: null }, "X")).toBeUndefined();
        expect(startWorldRelay(client, new EventTarget() as HTMLIFrameElement, app, "X")).toBeUndefined();
    });

    it("answers nobody but that frame on that site", async () => {
        await send(hello, "https://evil.example");
        await send(hello, "https://buzzar.example.evil.example");
        await send(hello, SITE, { postMessage: vi.fn() });
        await send(hello, "null");
        await send({ ...hello, api: "other" });
        expect(ask).not.toHaveBeenCalled();
        expect(answers()).toEqual([]);
    });

    it("asks once, and answers that site alone", async () => {
        await send(hello);
        expect(ask).toHaveBeenCalledOnce();
        expect(answers()).toEqual(["asking", "connected"]);
        const [, target, transfer] = frameWindow.postMessage.mock.calls[1];
        expect(target).toBe(SITE);
        expect(transfer).toHaveLength(1);
        // Again at once doesn't start anything afresh.
        await send(hello);
        expect(ask).toHaveBeenCalledOnce();
        expect(answers()).toEqual(["asking", "connected"]);
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
        await send(hello);
        expect(answers()).toEqual(["asking", "connected", "connected"]);
    });

    it("refuses when the user says no, or said so in settings", async () => {
        ask.mockResolvedValue(false);
        await send(hello);
        expect(answers()).toEqual(["asking", "refused"]);
        // "Not now" isn't asked about again while the app is open.
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5000);
        await send(hello);
        setConsent(ME, app.appId, SITE, "denied");
        vi.mocked(Date.now).mockReturnValue(Date.now() + 5000);
        await send(hello);
        expect(ask).toHaveBeenCalledOnce();
        expect(answers()).toEqual(["asking", "refused", "refused", "refused"]);
    });

    it("ends at once when it's turned off", async () => {
        await send(hello);
        setConsent(ME, app.appId, SITE, "denied");
        expect(answers()).toEqual(["asking", "connected", "refused"]);
    });

    it("ends when anything else loads in the frame", async () => {
        await send(hello);
        iframe.dispatchEvent(new Event("load"));
        // Turning it off has nothing left to end.
        setConsent(ME, app.appId, SITE, "denied");
        expect(answers()).toEqual(["asking", "connected", "refused"]);
    });

    it("takes a yes for that site, account and app alone", () => {
        setConsent(ME, app.appId, SITE, "allowed");
        expect(getConsent(ME, app.appId, SITE)).toBe("allowed");
        expect(getConsent(ME, app.appId, "https://elsewhere.example")).toBeUndefined();
        expect(getConsent("@other:example.org", app.appId, SITE)).toBeUndefined();
        expect(getConsent(ME, "bundled:other", SITE)).toBeUndefined();
    });
});
