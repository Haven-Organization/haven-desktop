/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MediaPipStore, MediaPipStoreEvent } from "./MediaPipStore";

describe("MediaPipStore", () => {
    let store: MediaPipStore;
    let host: HTMLDivElement;

    beforeEach(() => {
        store = new (MediaPipStore as unknown as new () => MediaPipStore)();
        host = document.createElement("div");
        document.body.append(host);
        vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
        vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
        vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    });

    afterEach(() => {
        store.close();
        host.remove();
        vi.restoreAllMocks();
    });

    it("plays a video from where it was, in the floating player", async () => {
        const onUpdate = vi.fn();
        store.on(MediaPipStoreEvent.Update, onUpdate);
        store.setHost(host);

        await store.open(
            { kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" },
            { time: 12, volume: 0.5 },
        );

        const video = host.querySelector("video")!;
        expect(video.getAttribute("src")).toBe("https://hs.example.org/video.mp4");
        expect(video.currentTime).toBe(12);
        expect(video.volume).toBe(0.5);
        expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
        expect(store.source?.title).toBe("Clip");
        expect(onUpdate).toHaveBeenCalled();
    });

    it("closes when the video plays to its end", async () => {
        store.setHost(host);
        await store.open({ kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" });
        host.querySelector("video")!.dispatchEvent(new Event("ended"));
        expect(store.source).toBeNull();
        expect(host.querySelector("video")).toBeNull();
    });

    it("shows the video once the floating player mounts", async () => {
        await store.open({ kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" });
        expect(host.querySelector("video")).toBeNull();
        store.setHost(host);
        expect(host.querySelector("video")).not.toBeNull();
    });

    it("takes over a video that just left the page, still playing, without loading it again", () => {
        const video = document.createElement("video");
        video.src = "https://hs.example.org/video.mp4";
        video.className = "mx_MVideoBody";
        video.style.width = "300px";
        (video as unknown as Record<string, unknown>)["__reactFiber$test"] = {};

        store.adopt(video, "Clip");

        // Kept in the page until the floating player mounts, so the browser doesn't pause it.
        expect(video.isConnected).toBe(true);
        expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
        expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled();
        expect(store.source).toEqual({ kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" });

        store.setHost(host);
        expect(host.querySelector("video")).toBe(video);
        expect(video.className).toBe("mx_MediaPip_media");
        expect(video.getAttribute("style")).toBeNull();
        expect(video.controls).toBe(true);
        expect(Object.keys(video).some((k) => k.startsWith("__react"))).toBe(false);
        expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
    });

    describe("borrowing a video still in its message", () => {
        let message: HTMLDivElement;
        let video: HTMLVideoElement;

        beforeEach(() => {
            message = document.createElement("div");
            video = document.createElement("video");
            video.src = "https://hs.example.org/video.mp4";
            video.className = "mx_MVideoBody";
            video.style.width = "300px";
            (video as unknown as Record<string, unknown>)["__reactFiber$test"] = { fiber: true };
            message.append(video);
            document.body.append(message);
            store.setHost(host);
        });

        afterEach(() => message.remove());

        it("plays it in the floating player, without stopping, leaving a placeholder", () => {
            store.borrow(video, "Clip");

            expect(host.querySelector("video")).toBe(video);
            expect(store.holds(video)).toBe(true);
            expect(message.querySelector(".mx_MediaPip_placeholder")).not.toBeNull();
            expect(video.className).toBe("mx_MediaPip_media");
            expect(Object.keys(video).some((k) => k.startsWith("__react"))).toBe(false);
            expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
            expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled();
        });

        it("goes back to its message, paused and as it was, when picture-in-picture closes", () => {
            store.borrow(video, "Clip");
            store.close();

            expect(message.firstChild).toBe(video);
            expect(message.querySelector(".mx_MediaPip_placeholder")).toBeNull();
            expect(host.querySelector("video")).toBeNull();
            expect(video.className).toBe("mx_MVideoBody");
            expect(video.style.width).toBe("300px");
            expect((video as unknown as Record<string, unknown>)["__reactFiber$test"]).toEqual({ fiber: true });
            expect(video.getAttribute("src")).toBe("https://hs.example.org/video.mp4");
            expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
            expect(HTMLMediaElement.prototype.load).not.toHaveBeenCalled();
            expect(store.holds(video)).toBe(false);
        });

        it("lets React take it out of its message meanwhile, and then stops it on closing", () => {
            store.borrow(video, "Clip");
            const sibling = document.createElement("span");
            message.insertBefore(sibling, video);
            expect(message.firstChild).toBe(sibling);

            message.removeChild(video);
            expect(message.querySelector(".mx_MediaPip_placeholder")).toBeNull();
            expect(host.querySelector("video")).toBe(video);

            store.close();
            expect(video.isConnected).toBe(false);
            expect(HTMLMediaElement.prototype.load).toHaveBeenCalled();
            expect(Object.hasOwn(message, "removeChild")).toBe(false);
        });

        it("stays out once its message has gone", () => {
            store.borrow(video, "Clip");
            message.remove();
            store.close();
            expect(video.isConnected).toBe(false);
            expect(video.parentNode).toBeNull();
        });
    });

    it("plays a decrypted file from a URL of its own, revoked when it closes", async () => {
        const createObjectURL = vi.fn(() => "blob:own");
        const revokeObjectURL = vi.fn();
        Object.assign(URL, { createObjectURL, revokeObjectURL });
        store.setHost(host);

        await store.open({ kind: "video", src: "", blob: new Blob(["x"]), title: "Secret" });
        expect(host.querySelector("video")!.getAttribute("src")).toBe("blob:own");

        store.close();
        expect(host.querySelector("video")).toBeNull();
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:own");
        expect(store.source).toBeNull();
    });

    it("starts a YouTube player where the inline one was", async () => {
        store.setHost(host);
        await store.open(
            { kind: "iframe", src: "https://www.youtube-nocookie.com/embed/abc", title: "Song", provider: "youtube" },
            { time: 42.7 },
        );

        const src = new URL(host.querySelector("iframe")!.src);
        expect(src.searchParams.get("start")).toBe("42");
        expect(src.searchParams.get("enablejsapi")).toBe("1");
        expect(src.searchParams.get("autoplay")).toBe("1");
    });

    it("replaces the video playing when another opens", async () => {
        store.setHost(host);
        await store.open({ kind: "video", src: "https://hs.example.org/one.mp4", title: "One" });
        await store.open({ kind: "video", src: "https://hs.example.org/two.mp4", title: "Two" });

        const videos = host.querySelectorAll("video");
        expect(videos).toHaveLength(1);
        expect(videos[0].getAttribute("src")).toBe("https://hs.example.org/two.mp4");
    });

    it("lets the player it came from play on until the floating one can take over", async () => {
        let ready = false;
        vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockImplementation(() => (ready ? 4 : 0));
        let time = 10;
        const live = { currentTime: () => time, stop: vi.fn() };
        store.setHost(host);
        await store.open({ kind: "audio", src: "https://hs.example.org/song.mp3", title: "Song" }, { time, live });
        const audio = host.querySelector("audio")!;

        // Still loading: the old player plays on.
        expect(live.stop).not.toHaveBeenCalled();

        time = 14;
        ready = true;
        audio.dispatchEvent(new Event("canplay"));
        // It moves on to where the old player has got to.
        await vi.waitFor(() => expect(audio.currentTime).toBe(14));
        expect(live.stop).not.toHaveBeenCalled();
        audio.dispatchEvent(new Event("seeked"));
        await vi.waitFor(() => expect(live.stop).toHaveBeenCalledTimes(1));
        expect(audio.currentTime).toBe(14);
        expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    });

    it("stops the player it came from when closed before taking over", async () => {
        const live = { currentTime: () => 0, stop: vi.fn() };
        await store.open({ kind: "audio", src: "https://hs.example.org/song.mp3", title: "Song" }, { live });
        store.close();
        expect(live.stop).toHaveBeenCalledTimes(1);
    });

    describe("pop out", () => {
        function mockPopoutWindow(): { pipWindow: Window; open: ReturnType<typeof vi.spyOn> } {
            const pipDocument = document.implementation.createHTMLDocument("pip");
            const pipWindow = {
                document: pipDocument,
                location: { pathname: "/haven/widget_popout.html" },
                closed: false,
                close: vi.fn(),
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            } as unknown as Window;
            Object.defineProperty(pipDocument, "readyState", { value: "complete" });
            const open = vi.spyOn(window, "open").mockReturnValue(pipWindow);
            return { pipWindow, open };
        }

        beforeEach(() => {
            // Media here has always loaded enough to play.
            vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
        });

        it("moves the floating video into Haven's pop-out page, carrying on from where it was", async () => {
            const { pipWindow, open } = mockPopoutWindow();
            store.setHost(host);
            await store.open({ kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" });
            const video = host.querySelector("video")!;
            video.currentTime = 12;
            // Playing (play() is stubbed, so it doesn't say so itself).
            vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(false);
            vi.mocked(HTMLMediaElement.prototype.play).mockClear();

            await store.popOut();

            const [url, name] = open.mock.calls[0];
            expect(new URL(url as string).pathname).toMatch(/\/widget_popout\.html$/);
            expect(name).toMatch(/^haven_widget_popout_/);
            expect(store.poppedOut).toBe(true);
            expect(host.querySelector("video")).toBeNull();
            expect(pipWindow.document.body.contains(video)).toBe(true);
            expect(pipWindow.document.title).toBe("Clip");
            expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();

            // The browser loads it again in the new window, from the start.
            video.currentTime = 0;
            await vi.waitFor(() => expect(video.currentTime).toBe(12));
            video.dispatchEvent(new Event("seeked"));
            await vi.waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled());
        });

        it("opens straight into a pop-out window when asked", async () => {
            const { pipWindow } = mockPopoutWindow();
            store.setHost(host);
            await store.open(
                { kind: "audio", src: "https://hs.example.org/song.mp3", title: "Song" },
                {},
                { popOut: true },
            );

            expect(store.poppedOut).toBe(true);
            expect(pipWindow.document.querySelector("audio")).not.toBeNull();
            expect(pipWindow.document.body.classList.contains("mx_MediaPip_audioWindow")).toBe(true);
            expect(host.querySelector("audio")).toBeNull();
        });

        it("floats over the app when the window is refused", async () => {
            vi.spyOn(window, "open").mockReturnValue(null);
            store.setHost(host);
            await store.open(
                { kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" },
                {},
                { popOut: true },
            );

            expect(store.poppedOut).toBe(false);
            expect(host.querySelector("video")).not.toBeNull();
        });

        it("stops the player it came from as the media moves to the pop-out window", async () => {
            const { pipWindow } = mockPopoutWindow();
            let time = 30;
            const live = { currentTime: () => time, stop: vi.fn() };
            const opening = store.open(
                { kind: "audio", src: "https://hs.example.org/song.mp3", title: "Song" },
                { time, live },
                { popOut: true },
            );
            time = 31;
            await opening;

            // It stops as the media moves, and the media carries on from where it had got to.
            expect(live.stop).toHaveBeenCalledTimes(1);
            const audio = pipWindow.document.querySelector("audio")!;
            await vi.waitFor(() => expect(audio.currentTime).toBe(31));
        });

        it("closes the window along with the media", async () => {
            const { pipWindow } = mockPopoutWindow();
            await store.open(
                { kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" },
                {},
                { popOut: true },
            );
            store.close();
            expect(pipWindow.close).toHaveBeenCalled();
        });

        it("stops when the user closes the window", async () => {
            const { pipWindow } = mockPopoutWindow();
            await store.open(
                { kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" },
                {},
                { popOut: true },
            );
            const onPageHide = (pipWindow.addEventListener as ReturnType<typeof vi.fn>).mock.calls.find(
                ([type]) => type === "pagehide",
            )![1] as () => void;
            onPageHide();
            expect(store.source).toBeNull();
        });
    });
});
