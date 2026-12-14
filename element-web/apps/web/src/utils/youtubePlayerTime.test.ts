/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";

import { YouTubeTimeTracker } from "./youtubePlayerTime";

describe("YouTubeTimeTracker", () => {
    afterEach(() => {
        document.body.innerHTML = "";
    });

    function report(iframe: HTMLIFrameElement, info: Record<string, unknown>): void {
        window.dispatchEvent(
            new MessageEvent("message", { source: iframe.contentWindow, data: JSON.stringify({ info }) }),
        );
    }

    it("follows the player, and says when its video ends", () => {
        const iframe = document.createElement("iframe");
        document.body.append(iframe);
        const onEnded = vi.fn();
        const tracker = new YouTubeTimeTracker(iframe, onEnded);
        iframe.dispatchEvent(new Event("load"));

        report(iframe, { playerState: 1, currentTime: 30 });
        expect(tracker.playing).toBe(true);
        expect(tracker.currentTime).toBe(30);
        expect(onEnded).not.toHaveBeenCalled();

        report(iframe, { playerState: 0 });
        report(iframe, { playerState: 0 });
        expect(tracker.playing).toBe(false);
        expect(onEnded).toHaveBeenCalledTimes(1);
        tracker.dispose();
    });
});
