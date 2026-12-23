/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "test-utils-rtl";

import { MediaPipStore } from "../../../stores/MediaPipStore";
import { MediaPipView, playerSize } from "./MediaPipView";
import { MediaPipButtons, handOffVideo } from "./MediaPipButtons";
import { PipOriginContext } from "../../../contexts/PipOriginContext";
import defaultDispatcher from "../../../dispatcher/dispatcher";
import { Action } from "../../../dispatcher/actions";

describe("MediaPipView", () => {
    beforeEach(() => {
        vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
        vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
        vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
    });

    afterEach(() => {
        act(() => MediaPipStore.instance.close());
        vi.restoreAllMocks();
    });

    it("shows nothing until a video opens", () => {
        render(<MediaPipView />);
        expect(document.querySelector(".mx_MediaPip")).toBeNull();
    });

    it("plays the video handed over by the buttons, in the top right below the room header", async () => {
        const header = document.createElement("div");
        header.className = "mx_RoomHeader";
        vi.spyOn(header, "getBoundingClientRect").mockReturnValue({ bottom: 64 } as DOMRect);
        document.body.append(header);

        const inline = document.createElement("video");
        inline.src = "https://hs.example.org/video.mp4";
        // The copy can play straight away.
        vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
        render(
            <>
                <MediaPipView />
                <MediaPipButtons getHandoff={() => handOffVideo(inline, "Clip")} />
            </>,
        );

        fireEvent.click(screen.getByRole("button", { name: "Picture in picture" }));

        const player = await screen.findByRole("complementary", { name: "Media player: Clip" });
        expect(player.querySelector("video")?.getAttribute("src")).toBe("https://hs.example.org/video.mp4");
        expect(player.style.top).toBe("72px");
        expect(parseFloat(player.style.left) + parseFloat(player.style.width)).toBe(window.innerWidth - 16);
        // The inline one stops once the copy is playing, so they don't play alongside.
        await waitFor(() => expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled());
        header.remove();
    });

    it("goes back to the message the media came from", async () => {
        const dispatch = vi.spyOn(defaultDispatcher, "dispatch").mockImplementation(() => {});
        const inline = document.createElement("video");
        inline.src = "https://hs.example.org/video.mp4";
        render(
            <>
                <MediaPipView />
                <PipOriginContext.Provider value={{ roomId: "!room:example.org", eventId: "$event" }}>
                    <MediaPipButtons getHandoff={() => handOffVideo(inline, "Clip")} />
                </PipOriginContext.Provider>
            </>,
        );

        fireEvent.click(screen.getByRole("button", { name: "Picture in picture" }));
        fireEvent.click(await screen.findByRole("button", { name: "Go to message" }));

        expect(dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                action: Action.ViewRoom,
                room_id: "!room:example.org",
                event_id: "$event",
                highlighted: true,
            }),
        );
    });

    it("has no way back for media that isn't from a message", async () => {
        render(<MediaPipView />);
        await act(() =>
            MediaPipStore.instance.open({ kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" }),
        );
        expect(screen.queryByRole("button", { name: "Go to message" })).toBeNull();
    });

    it("keeps playing the same video while the rest of the app changes", async () => {
        const { rerender } = render(<MediaPipView key="app" />);
        await act(() =>
            MediaPipStore.instance.open({ kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" }),
        );
        const video = document.querySelector(".mx_MediaPip video");

        rerender(<MediaPipView key="app" />);
        expect(document.querySelector(".mx_MediaPip video")).toBe(video);
    });

    it("fits the video's shape into a small box", () => {
        expect(playerSize(16 / 9)).toEqual({ width: 360, height: 203 });
        // A tall video is kept wide enough for its controls.
        expect(playerSize(9 / 16)).toEqual({ width: 180, height: 320 });
        // An embedded player needs more room for its own.
        expect(playerSize(16 / 9, { width: 100, height: 100 }, true).width).toBe(240);
    });

    async function openPlayer(): Promise<{ player: HTMLElement; video: HTMLVideoElement }> {
        render(<MediaPipView />);
        await act(() =>
            MediaPipStore.instance.open({ kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" }),
        );
        const player = document.querySelector<HTMLElement>(".mx_MediaPip")!;
        player.setPointerCapture = vi.fn();
        player.releasePointerCapture = vi.fn();
        player.hasPointerCapture = vi.fn().mockReturnValue(true);
        const left = parseFloat(player.style.left);
        const top = parseFloat(player.style.top);
        vi.spyOn(player, "getBoundingClientRect").mockReturnValue({
            left,
            top,
            right: left + 360,
            bottom: top + 203,
        } as DOMRect);
        return { player, video: player.querySelector("video")! };
    }

    it("drags by the video itself, without the drag playing or pausing it", async () => {
        const { player, video } = await openPlayer();
        const left = parseFloat(player.style.left);
        const top = parseFloat(player.style.top);
        const onClick = vi.fn();
        video.addEventListener("click", onClick);

        fireEvent.pointerDown(video, { button: 0, clientX: left + 100, clientY: top + 50, pointerId: 1 });
        fireEvent.pointerMove(video, { clientX: left + 50, clientY: top + 90, pointerId: 1 });
        fireEvent.pointerUp(video, { clientX: left + 50, clientY: top + 90, pointerId: 1 });
        fireEvent.click(video);

        expect(parseFloat(player.style.left)).toBe(left - 50);
        expect(parseFloat(player.style.top)).toBe(top + 40);
        expect(onClick).not.toHaveBeenCalled();

        // The next click is an ordinary one again.
        fireEvent.click(video);
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it("leaves a press on the video's controls, or a small wobble, to the video", async () => {
        const { player, video } = await openPlayer();
        const left = parseFloat(player.style.left);
        const top = parseFloat(player.style.top);

        // On the controls along the bottom.
        fireEvent.pointerDown(video, { button: 0, clientX: left + 100, clientY: top + 190, pointerId: 1 });
        fireEvent.pointerMove(video, { clientX: left + 160, clientY: top + 190, pointerId: 1 });
        fireEvent.pointerUp(video, { pointerId: 1 });
        // A click that moves less than the drag threshold.
        fireEvent.pointerDown(video, { button: 0, clientX: left + 100, clientY: top + 50, pointerId: 2 });
        fireEvent.pointerMove(video, { clientX: left + 102, clientY: top + 51, pointerId: 2 });
        fireEvent.pointerUp(video, { pointerId: 2 });

        expect(parseFloat(player.style.left)).toBe(left);
        expect(parseFloat(player.style.top)).toBe(top);
        expect(player.setPointerCapture).not.toHaveBeenCalled();
    });

    it("doesn't follow the link a video's buttons are in, such as a reply's preview", async () => {
        const inline = document.createElement("video");
        inline.src = "https://hs.example.org/video.mp4";
        const open = vi.spyOn(MediaPipStore.instance, "open").mockResolvedValue();
        render(
            <a href="https://matrix.to/#/!room:example.org/$event">
                <MediaPipButtons getHandoff={() => handOffVideo(inline, "Clip")} />
            </a>,
        );

        // fireEvent returns false when the click's default action was cancelled.
        expect(fireEvent.click(screen.getByRole("button", { name: "Picture in picture" }))).toBe(false);
        await waitFor(() => expect(open).toHaveBeenCalled());
    });

    it("gives audio a title bar to drag it by", async () => {
        render(<MediaPipView />);
        await act(() =>
            MediaPipStore.instance.open({ kind: "audio", src: "https://hs.example.org/song.mp3", title: "Song" }),
        );
        const player = document.querySelector<HTMLElement>(".mx_MediaPip")!;
        expect(player.querySelector("audio")).not.toBeNull();
        expect(player.style.width).toBe("320px");
        const titleBar = player.querySelector<HTMLElement>(".mx_MediaPip_titleBar")!;
        expect(titleBar).toHaveTextContent("Song");
        player.setPointerCapture = vi.fn();
        player.hasPointerCapture = vi.fn().mockReturnValue(true);
        player.releasePointerCapture = vi.fn();
        const left = parseFloat(player.style.left);
        const top = parseFloat(player.style.top);

        // Not by its controls...
        const audio = player.querySelector("audio")!;
        fireEvent.pointerDown(audio, { button: 0, clientX: left + 50, clientY: top + 60, pointerId: 1 });
        fireEvent.pointerMove(audio, { clientX: left + 10, clientY: top + 120, pointerId: 1 });
        fireEvent.pointerUp(audio, { pointerId: 1 });
        expect(parseFloat(player.style.left)).toBe(left);

        // ...but by its title bar.
        fireEvent.pointerDown(titleBar, { button: 0, clientX: left + 50, clientY: top + 10, pointerId: 2 });
        fireEvent.pointerMove(titleBar, { clientX: left + 10, clientY: top + 70, pointerId: 2 });
        fireEvent.pointerUp(titleBar, { pointerId: 2 });
        expect(parseFloat(player.style.left)).toBe(left - 40);
        expect(parseFloat(player.style.top)).toBe(top + 60);
    });

    it("gives an embedded player a title bar to drag it by, clear of the player", async () => {
        render(<MediaPipView />);
        await act(() =>
            MediaPipStore.instance.open({
                kind: "iframe",
                src: "https://www.youtube-nocookie.com/embed/abc",
                title: "Song video",
                provider: "youtube",
            }),
        );
        const player = document.querySelector<HTMLElement>(".mx_MediaPip")!;
        expect(player.querySelector(".mx_MediaPip_titleBar")).toHaveTextContent("Song video");
        expect(player.querySelector(".mx_MediaPip_bar")).toBeNull();
        // The player, plus the title bar above it.
        expect(player.style.height).toBe(`${203 + 28}px`);
    });

    // Last: the size the user gives a player carries over to the next one.
    describe("resizing", () => {
        function corner(player: HTMLElement, which: string): HTMLElement {
            const handle = player.querySelector<HTMLElement>(`.mx_MediaPip_resize--${which}`)!;
            handle.setPointerCapture = vi.fn();
            handle.hasPointerCapture = vi.fn().mockReturnValue(true);
            handle.releasePointerCapture = vi.fn();
            return handle;
        }

        function dragHandle(handle: HTMLElement, dx: number, dy: number): void {
            fireEvent.pointerDown(handle, { button: 0, clientX: 500, clientY: 300, pointerId: 7 });
            fireEvent.pointerMove(handle, { clientX: 500 + dx, clientY: 300 + dy, pointerId: 7 });
            fireEvent.pointerUp(handle, { pointerId: 7 });
        }

        it("resizes from a corner, keeping the video's shape and the opposite corner", async () => {
            const { player } = await openPlayer();
            const right = parseFloat(player.style.left) + parseFloat(player.style.width);
            const bottom = parseFloat(player.style.top) + parseFloat(player.style.height);

            dragHandle(corner(player, "sw"), -90, 0);

            expect(player.style.width).toBe("450px");
            expect(player.style.height).toBe("253px");
            // The top right corner stays put.
            expect(parseFloat(player.style.left) + 450).toBe(right);
            expect(parseFloat(player.style.top) + 253).not.toBe(bottom);
        });

        it("stays big enough for its controls, and no bigger than most of the window", async () => {
            const { player } = await openPlayer();
            dragHandle(corner(player, "se"), -1000, 0);
            expect(player.style.width).toBe("180px");

            dragHandle(corner(player, "se"), 3000, 0);
            expect(parseFloat(player.style.width)).toBeLessThanOrEqual(window.innerWidth * 0.8);
            expect(parseFloat(player.style.height)).toBeLessThanOrEqual(window.innerHeight * 0.8);
        });
    });

    it("closes", async () => {
        render(<MediaPipView />);
        await act(() =>
            MediaPipStore.instance.open({ kind: "video", src: "https://hs.example.org/video.mp4", title: "Clip" }),
        );
        fireEvent.click(screen.getByRole("button", { name: "Close" }));
        expect(document.querySelector(".mx_MediaPip")).toBeNull();
        expect(MediaPipStore.instance.source).toBeNull();
    });
});
