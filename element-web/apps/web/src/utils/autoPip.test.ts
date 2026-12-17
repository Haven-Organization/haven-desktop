/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SettingsStore from "../settings/SettingsStore";
import { MediaPipStore } from "../stores/MediaPipStore";
import { watchAutoPip, watchUserPlaying, withoutAutoPip } from "./autoPip";

describe("autoPip", () => {
    let observerCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined;
    let settingOn: boolean;
    let open: ReturnType<typeof vi.spyOn>;
    const handoff = { source: { kind: "video" as const, src: "https://hs.example.org/v.mp4", title: "Clip" } };

    beforeEach(() => {
        settingOn = true;
        vi.spyOn(SettingsStore, "getValue").mockImplementation(((name: string) =>
            name === "Haven.autoPipMedia" ? settingOn : undefined) as typeof SettingsStore.getValue);
        open = vi.spyOn(MediaPipStore.instance, "open").mockResolvedValue();
        vi.stubGlobal(
            "IntersectionObserver",
            class {
                public constructor(callback: typeof observerCallback) {
                    observerCallback = callback;
                }
                public observe(): void {}
                public disconnect(): void {}
            },
        );
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    function watch(playing = true): () => void {
        return watchAutoPip(document.createElement("div"), { isPlaying: () => playing, getHandoff: () => handoff });
    }

    it("moves media the user is playing to picture-in-picture when it's scrolled out of view", async () => {
        watch();
        observerCallback!([{ isIntersecting: true }]);
        expect(open).not.toHaveBeenCalled();

        observerCallback!([{ isIntersecting: false }]);
        await vi.waitFor(() => expect(open).toHaveBeenCalledWith(handoff.source, undefined));
    });

    it("moves the playing element itself when it's scrolled out of view, if it can", async () => {
        const element = document.createElement("div");
        const borrow = vi.fn(() => true);
        watchAutoPip(element, { isPlaying: () => true, getHandoff: () => handoff, borrow });
        observerCallback!([{ isIntersecting: false }]);
        expect(borrow).toHaveBeenCalledTimes(1);
        await Promise.resolve();
        expect(open).not.toHaveBeenCalled();
    });

    it("leaves media that's already in picture-in-picture", async () => {
        const element = document.createElement("div");
        vi.spyOn(MediaPipStore.instance, "holds").mockImplementation((e) => e === element);
        const borrow = vi.fn(() => true);
        const stop = watchAutoPip(element, { isPlaying: () => true, getHandoff: () => handoff, borrow });
        observerCallback!([{ isIntersecting: false }]);
        stop();
        await Promise.resolve();
        expect(borrow).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });

    it("moves the playing element itself once it has left the page, else hands it over as usual", async () => {
        const adopt = vi.fn(() => true);
        let stop = watchAutoPip(document.createElement("div"), {
            isPlaying: () => true,
            getHandoff: () => handoff,
            adopt,
        });
        stop();
        // Not yet: React takes it out of the page later in the same commit.
        expect(adopt).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(adopt).toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();

        // Still in the page (something else kept it): the usual handover.
        stop = watchAutoPip(document.createElement("div"), {
            isPlaying: () => true,
            getHandoff: () => handoff,
            adopt: () => false,
        });
        stop();
        await vi.waitFor(() => expect(open).toHaveBeenCalledWith(handoff.source, undefined));
    });

    it("moves it when the player goes away while playing, e.g. on going to another room", async () => {
        const stop = watch();
        stop();
        await vi.waitFor(() => expect(open).toHaveBeenCalled());
    });

    it("leaves media that isn't playing", async () => {
        const stop = watch(false);
        observerCallback!([{ isIntersecting: false }]);
        stop();
        await Promise.resolve();
        expect(open).not.toHaveBeenCalled();
    });

    it("does nothing with the setting off", async () => {
        settingOn = false;
        const stop = watch();
        observerCallback!([{ isIntersecting: false }]);
        stop();
        await Promise.resolve();
        expect(open).not.toHaveBeenCalled();
    });

    it("leaves a player closed on purpose", async () => {
        const stop = watch();
        withoutAutoPip(stop);
        await Promise.resolve();
        expect(open).not.toHaveBeenCalled();
    });

    describe("watchUserPlaying", () => {
        function setActivation(isActive: boolean): void {
            vi.stubGlobal("navigator", { ...navigator, userActivation: { isActive } });
        }

        it("counts media the user started", () => {
            setActivation(true);
            const video = document.createElement("video");
            const playing = watchUserPlaying(video);
            video.dispatchEvent(new Event("play"));
            expect(playing.isPlaying()).toBe(true);
            video.dispatchEvent(new Event("pause"));
            expect(playing.isPlaying()).toBe(false);
        });

        it("doesn't count a looping video, shown as a GIF", () => {
            setActivation(true);
            const video = document.createElement("video");
            video.loop = true;
            const playing = watchUserPlaying(video);
            video.dispatchEvent(new Event("play"));
            expect(playing.isPlaying()).toBe(false);
        });

        it("doesn't count a video that started on its own", () => {
            setActivation(false);
            const video = document.createElement("video");
            const playing = watchUserPlaying(video);
            video.dispatchEvent(new Event("play"));
            expect(playing.isPlaying()).toBe(false);
        });
    });
});
