/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React from "react";
import { composeStories } from "@storybook/react-vite";
import { fireEvent, render, screen } from "@test-utils";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import { MockViewModel } from "../../../../../core/viewmodel/MockViewModel";
import * as stories from "./VideoBodyView.stories";
import {
    VideoBodyView,
    VideoBodyViewState,
    type VideoBodyViewActions,
    type VideoBodyViewSnapshot,
} from "./VideoBodyView";

const { Ready, Hidden, ErrorState } = composeStories(stories);

class TestVideoBodyViewModel extends MockViewModel<VideoBodyViewSnapshot> implements VideoBodyViewActions {
    public onPreviewClick?: VideoBodyViewActions["onPreviewClick"];
    public onPlay?: VideoBodyViewActions["onPlay"];
    public onGifClick?: VideoBodyViewActions["onGifClick"];

    public constructor(snapshot: VideoBodyViewSnapshot, actions: VideoBodyViewActions = {}) {
        super(snapshot);
        this.onPreviewClick = actions.onPreviewClick;
        this.onPlay = actions.onPlay;
        this.onGifClick = actions.onGifClick;
    }
}

describe("VideoBodyView", () => {
    it.each([
        ["ready", Ready],
        ["hidden", Hidden],
        ["error", ErrorState],
    ])("matches snapshot for %s story", (_name, Story) => {
        const { container } = render(<Story />);
        expect(container).toMatchSnapshot();
    });

    it("renders the hidden preview button and wires the click handler", () => {
        const onPreviewClick = vi.fn();
        const vm = new TestVideoBodyViewModel(
            {
                state: VideoBodyViewState.HIDDEN,
                hiddenButtonLabel: "Show video",
                maxWidth: 320,
                maxHeight: 180,
                aspectRatio: "16/9",
            },
            { onPreviewClick },
        );

        render(<VideoBodyView vm={vm} />);

        fireEvent.click(screen.getByRole("button", { name: "Show video" }));
        expect(onPreviewClick).toHaveBeenCalledTimes(1);
    });

    it("renders a loading spinner while the media is being prepared", () => {
        const vm = new TestVideoBodyViewModel({
            state: VideoBodyViewState.LOADING,
            maxWidth: 320,
            maxHeight: 180,
            aspectRatio: "16/9",
        });

        render(<VideoBodyView vm={vm} />);

        expect(screen.getByRole("progressbar")).toBeInTheDocument();
    });

    it("renders an error message when media processing fails", () => {
        const vm = new TestVideoBodyViewModel({
            state: VideoBodyViewState.ERROR,
            errorLabel: "Error decrypting video",
        });

        render(<VideoBodyView vm={vm} />);

        expect(screen.getByText("Error decrypting video")).toBeInTheDocument();
    });

    it("renders a video element with the expected attributes and file body content", () => {
        const onPlay = vi.fn();
        const vm = new TestVideoBodyViewModel(
            {
                state: VideoBodyViewState.READY,
                videoLabel: "Product demo video",
                maxWidth: 320,
                maxHeight: 180,
                aspectRatio: "16/9",
                src: "https://example.org/demo.mp4",
                poster: "https://example.org/demo-poster.jpg",
                preload: "none",
                controls: true,
                muted: true,
                autoPlay: true,
            },
            { onPlay },
        );

        const videoRef = React.createRef<HTMLVideoElement>();
        render(
            <VideoBodyView vm={vm} videoRef={videoRef}>
                <div>File body slot</div>
            </VideoBodyView>,
        );

        const video = screen.getByLabelText("Product demo video") as HTMLVideoElement;
        expect(video).toHaveStyle({ position: "relative" });
        expect(video).toHaveAttribute("src", "https://example.org/demo.mp4");
        expect(video).toHaveAttribute("poster", "https://example.org/demo-poster.jpg");
        expect(video).toHaveAttribute("preload", "none");
        expect(video).toHaveAttribute("controlslist", "nodownload");
        expect(video).toHaveAttribute("crossorigin", "anonymous");
        expect(video.muted).toBe(true);
        expect(video.autoplay).toBe(true);
        expect(videoRef.current).toBe(video);
        expect(screen.getByText("File body slot")).toBeInTheDocument();

        fireEvent.play(video);
        expect(onPlay).toHaveBeenCalledTimes(1);
    });

    // Haven: regression coverage for the removal of the runtime playback-error overlay. A native
    // <video> `error` event used to be wired through vm.onError to swap the whole player for an
    // "Unable to play video due to error" label - it false-positived (e.g. right after a video
    // played through to the end), so the wiring was dropped. An upstream merge that brings back an
    // onError prop on the <video>, or on VideoBodyViewActions, fails here.
    describe("Haven: videos without a size in the event", () => {
        const ready = (aspectRatio?: string): TestVideoBodyViewModel =>
            new TestVideoBodyViewModel({
                state: VideoBodyViewState.READY,
                videoLabel: "clip.mp4",
                maxWidth: 324,
                maxHeight: 324,
                aspectRatio,
                src: "https://example.org/clip.mp4",
                controls: true,
            });

        it("lets the video take its own shape within the max size, so its controls aren't cropped", () => {
            const { container } = render(<VideoBodyView vm={ready()} />);
            const box = container.querySelector<HTMLElement>("[data-video-body-mask-target]")!;
            expect(box.className).toMatch(/unsized/);
            expect(box.style.width).toBe("");
            expect(box.style.maxWidth).toBe("324px");
            expect(box.style.maxHeight).toBe("324px");
        });

        it("still reserves a fixed box when the event gives a size", () => {
            const { container } = render(<VideoBodyView vm={ready("9/16")} />);
            const box = container.querySelector<HTMLElement>("[data-video-body-mask-target]")!;
            expect(box.className).not.toMatch(/unsized/);
            expect(box.style.width).toBe("min(100%, 324px)");
            expect(box.style.aspectRatio).toBe("9 / 16");
        });
    });

    describe("Haven: no runtime playback-error overlay", () => {
        const readySnapshot: VideoBodyViewSnapshot = {
            state: VideoBodyViewState.READY,
            videoLabel: "Product demo video",
            maxWidth: 320,
            maxHeight: 180,
            aspectRatio: "16/9",
            src: "https://example.org/demo.mp4",
            controls: true,
        };

        it("keeps rendering the video when the <video> element dispatches an error event", () => {
            const vm = new TestVideoBodyViewModel(readySnapshot);
            render(<VideoBodyView vm={vm} />);
            const video = screen.getByLabelText("Product demo video");

            fireEvent.error(video);

            expect(screen.getByLabelText("Product demo video")).toBeInTheDocument();
            expect(screen.getByLabelText("Product demo video")).toBe(video);
            expect(screen.queryByText(/unable to play video/i)).not.toBeInTheDocument();
        });

        it("does not call an onError handler on the view model, even if one is present", () => {
            const vm = new TestVideoBodyViewModel(readySnapshot);
            const onError = vi.fn();
            Object.assign(vm, { onError });
            render(<VideoBodyView vm={vm} />);

            fireEvent.error(screen.getByLabelText("Product demo video"));

            expect(onError).not.toHaveBeenCalled();
        });

        it("has no onError in VideoBodyViewActions", () => {
            expectTypeOf<VideoBodyViewActions>().not.toHaveProperty("onError");
        });
    });

    it("Haven: opens a GIF when clicked or activated from the keyboard, with its name on hover", () => {
        const onGifClick = vi.fn();
        const vm = new TestVideoBodyViewModel(
            {
                state: VideoBodyViewState.READY,
                videoLabel: "dance.mp4",
                src: "https://example.org/dance.mp4",
                gif: true,
                gifLabel: "GIF",
                playOnHover: true,
                bannerLabel: "dance.mp4 (1 MB)",
            },
            { onGifClick },
        );
        render(<VideoBodyView vm={vm} />);

        const gif = screen.getByRole("button", { name: "dance.mp4" });
        expect(screen.queryByText("(1 MB)", { exact: false })).not.toBeInTheDocument();
        expect(screen.getByText("GIF")).toBeInTheDocument();

        fireEvent.mouseEnter(gif);
        // The name and the extension with the size are separate parts, so the size always fits.
        expect(screen.getByText(".mp4 (1 MB)").parentElement).toHaveTextContent("dance.mp4 (1 MB)");
        expect(screen.queryByText("GIF")).not.toBeInTheDocument();

        fireEvent.click(gif);
        fireEvent.keyDown(gif, { key: "Enter" });
        expect(onGifClick).toHaveBeenCalledTimes(2);

        fireEvent.mouseLeave(gif);
        expect(screen.queryByText("(1 MB)", { exact: false })).not.toBeInTheDocument();
    });

    it("Haven: cuts the name short, not the size, when a narrow GIF's banner doesn't fit", () => {
        const vm = new TestVideoBodyViewModel({
            state: VideoBodyViewState.READY,
            videoLabel: "179727626923648.mp4",
            src: "https://example.org/a.mp4",
            gif: true,
            playOnHover: true,
            maxWidth: 182,
            maxHeight: 320,
            aspectRatio: "182 / 320",
            bannerLabel: "179727626923648...mp4 (3.1 MB)",
        });
        render(
            <div style={{ width: "120px" }}>
                <VideoBodyView vm={vm} />
            </div>,
        );
        fireEvent.mouseEnter(screen.getByRole("button", { name: "179727626923648.mp4" }));

        const tail = screen.getByText("...mp4 (3.1 MB)");
        const banner = tail.parentElement!;
        const head = screen.getByText("179727626923648");
        // The name is narrower than its text; the extension and size are shown whole, inside the banner.
        expect(head.clientWidth).toBeLessThan(head.scrollWidth);
        expect(tail.clientWidth).toBe(tail.scrollWidth);
        expect(tail.getBoundingClientRect().right).toBeLessThanOrEqual(banner.getBoundingClientRect().right);
        expect(banner.getBoundingClientRect().right).toBeLessThanOrEqual(
            banner.parentElement!.getBoundingClientRect().right,
        );
    });
});
