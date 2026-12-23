/*
 * Copyright 2025 New Vector Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventType, MatrixEvent } from "matrix-js-sdk/src/matrix";
import { render, screen, act, fireEvent, waitFor } from "test-utils-rtl";

import { MockedPlayback } from "../../../audio/__mocks__";
import { type Playback, PlaybackState } from "../../../audio/Playback";
import MAudioBody from "./MAudioBody";
import { PlaybackManager } from "../../../audio/PlaybackManager";
import { type MediaEventHelper } from "../../../utils/MediaEventHelper";
import { MediaPipStore } from "../../../stores/MediaPipStore";

describe("<MAudioBody />", () => {
    let event: MatrixEvent;

    const mediaEventHelper = {
        sourceBlob: {
            value: {
                arrayBuffer: () => new ArrayBuffer(8),
            },
        },
    } as unknown as MediaEventHelper;

    beforeEach(() => {
        const playback = Object.assign(new MockedPlayback(PlaybackState.Decoding, 50, 10), {
            pause: vi.fn().mockResolvedValue(undefined),
        }) as unknown as Playback;
        vi.spyOn(PlaybackManager.instance, "createPlaybackInstance").mockReturnValue(playback);

        event = new MatrixEvent({
            room_id: "!room:server",
            sender: "@alice.example.org",
            type: EventType.RoomMessage,
            content: {
                body: "audio name ",
                msgtype: "m.audio",
                url: "mxc://server/audio",
            },
        });
    });

    it("should render", async () => {
        await act(() => render(<MAudioBody mxEvent={event} mediaEventHelper={mediaEventHelper} />));
        expect(await screen.findByRole("region", { name: "Audio player" })).toBeInTheDocument();
    });

    it("should show the body as the title when there is no filename", async () => {
        await act(() => render(<MAudioBody mxEvent={event} mediaEventHelper={mediaEventHelper} />));
        expect(await screen.findByRole("region", { name: "Audio player" })).toBeInTheDocument();
        expect(screen.getByText("audio name")).toBeInTheDocument();
    });

    it("should prefer the filename over the body as the title", async () => {
        // A caption puts the human readable text in `body` and the actual file name in `filename`.
        event.getContent().filename = "recording.ogg";
        event.getContent().body = "Listen to this!";

        await act(() => render(<MAudioBody mxEvent={event} mediaEventHelper={mediaEventHelper} />));
        expect(await screen.findByRole("region", { name: "Audio player" })).toBeInTheDocument();
        expect(screen.getByText("recording.ogg")).toBeInTheDocument();
        expect(screen.queryByText("Listen to this!")).not.toBeInTheDocument();
    });

    it("hands the file over to picture-in-picture, from where it was", async () => {
        const blob = new Blob(["audio"]);
        const helper = {
            sourceBlob: { value: Object.assign(blob, { arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }) },
        } as unknown as MediaEventHelper;
        const open = vi.spyOn(MediaPipStore.instance, "open").mockResolvedValue();

        await act(() => render(<MAudioBody mxEvent={event} mediaEventHelper={helper} />));
        fireEvent.click(await screen.findByRole("button", { name: "Picture in picture" }));

        await waitFor(() =>
            expect(open).toHaveBeenCalledWith(
                { kind: "audio", src: "", blob, title: "audio name" },
                {
                    time: expect.any(Number),
                    live: { currentTime: expect.any(Function), stop: expect.any(Function) },
                },
                { popOut: false },
            ),
        );
    });

    it("plays on while picture-in-picture takes over, even once the message has gone", async () => {
        const playback = PlaybackManager.instance.createPlaybackInstance(new ArrayBuffer(8));
        const blob = new Blob(["audio"]);
        const helper = {
            sourceBlob: { value: Object.assign(blob, { arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) }) },
        } as unknown as MediaEventHelper;
        const open = vi.spyOn(MediaPipStore.instance, "open").mockResolvedValue();

        const { unmount } = await act(() => render(<MAudioBody mxEvent={event} mediaEventHelper={helper} />));
        fireEvent.click(await screen.findByRole("button", { name: "Picture in picture" }));
        await waitFor(() => expect(open).toHaveBeenCalled());
        unmount();
        expect(playback.destroy).not.toHaveBeenCalled();

        // Picture-in-picture has taken over.
        open.mock.calls[0][1]!.live!.stop();
        expect(playback.destroy).toHaveBeenCalled();
    });
});
