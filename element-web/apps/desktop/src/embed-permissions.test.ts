/*
 * Haven: tests for what sites embedded in the app may use.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import { EmbedPermissions, isCameraOrMicrophone, isOwnUrl } from "./embed-permissions";

const own = { requestingUrl: "vector://vector/webapp/" };
const site = { requestingUrl: "https://site.example/page?x" };

describe("EmbedPermissions", () => {
    let now: number;
    let answer: boolean;
    let took: number;
    const ask = vi.fn();
    let permissions: EmbedPermissions;

    beforeEach(() => {
        now = 0;
        answer = true;
        took = 2000;
        ask.mockReset().mockImplementation(async () => {
            now += took;
            return answer;
        });
        permissions = new EmbedPermissions(ask, () => now);
    });

    it("knows Haven's own pages", () => {
        expect(isOwnUrl("vector://vector/webapp/index.html")).toBe(true);
        for (const url of ["vector://other/", "https://vector/", "about:blank", "", undefined]) {
            expect(isOwnUrl(url)).toBe(false);
        }
    });

    it("lets Haven itself, and nothing in a game", async () => {
        expect(await permissions.request("clipboard-read", own)).toBe(true);
        expect(permissions.check("media", "vector://vector/", own)).toBe(true);
        const game = { requestingUrl: "webxdc://0123456789abcdef/" };
        expect(await permissions.request("media", game)).toBe(false);
        expect(await permissions.request("fullscreen", game)).toBe(false);
        expect(ask).not.toHaveBeenCalled();
    });

    it("lets sites do what's harmless, and refuses what isn't", async () => {
        expect(await permissions.request("fullscreen", site)).toBe(true);
        expect(permissions.check("pointerLock", "https://site.example", site)).toBe(true);
        for (const permission of ["clipboard-read", "geolocation", "notifications", "usb", "unknown"]) {
            expect(await permissions.request(permission, site)).toBe(false);
            expect(permissions.check(permission, "https://site.example", site)).toBe(false);
        }
        expect(await permissions.request("media", { requestingUrl: "about:blank" })).toBe(false);
        expect(ask).not.toHaveBeenCalled();
    });

    it("asks about the microphone and camera, once for each", async () => {
        const audio = { ...site, mediaTypes: ["audio" as const] };
        expect(permissions.check("media", "", { ...site, mediaType: "audio" })).toBe(false);
        expect(await permissions.request("media", audio)).toBe(true);
        expect(ask.mock.calls[0][0]).toBe("Let https://site.example use your microphone?");
        expect(await permissions.request("media", audio)).toBe(true);
        expect(ask).toHaveBeenCalledTimes(1);
        expect(permissions.check("media", "", { ...site, mediaType: "audio" })).toBe(true);
        expect(permissions.check("media", "", { ...site, mediaType: "video" })).toBe(false);
        await permissions.request("media", { ...site, mediaTypes: ["audio", "video"] });
        await permissions.request("media", { requestingUrl: "https://other.example", mediaTypes: ["audio"] });
        expect(ask).toHaveBeenCalledTimes(3);
    });

    it("asks every time about screens and links", async () => {
        for (let i = 0; i < 2; i++) {
            expect(await permissions.request("media", { ...site, mediaTypes: [] })).toBe(true);
            expect(await permissions.request("openExternal", { ...site, externalURL: "element://x" })).toBe(true);
        }
        expect(ask).toHaveBeenCalledTimes(4);
    });

    it("doesn't ask again right after a refusal, nor twice at once", async () => {
        answer = false;
        const audio = { ...site, mediaTypes: ["audio" as const] };
        expect(await Promise.all([permissions.request("media", audio), permissions.request("media", audio)])).toEqual([
            false,
            false,
        ]);
        expect(await permissions.request("media", audio)).toBe(false);
        expect(ask).toHaveBeenCalledTimes(1);
        now += 61_000;
        answer = true;
        expect(await permissions.request("media", audio)).toBe(true);
    });

    it("asks again when the answer came too quickly to be one", async () => {
        took = 100;
        ask.mockImplementationOnce(async () => {
            now += 100;
            took = 2000;
            return true;
        });
        await permissions.request("media", { ...site, mediaTypes: ["audio"] });
        expect(ask).toHaveBeenCalledTimes(2);
    });
});

describe("isCameraOrMicrophone", () => {
    it("is true for camera and microphone requests and checks", () => {
        expect(isCameraOrMicrophone("media", { mediaTypes: ["audio"] })).toBe(true);
        expect(isCameraOrMicrophone("media", { mediaTypes: ["video", "audio"] })).toBe(true);
        expect(isCameraOrMicrophone("media", { mediaType: "video" })).toBe(true);
        expect(isCameraOrMicrophone("media", { mediaType: "unknown" })).toBe(true);
    });

    it("is false for screen capture without a picker and for anything else", () => {
        expect(isCameraOrMicrophone("media", { mediaTypes: [] })).toBe(false);
        expect(isCameraOrMicrophone("media", {})).toBe(false);
        expect(isCameraOrMicrophone("openExternal", { externalURL: "mailto:a@b.c" })).toBe(false);
        expect(isCameraOrMicrophone("fullscreen", {})).toBe(false);
    });
});
