/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React from "react";
import { describe, it, expect } from "vitest";
import { render } from "@test-utils";

import { MediaBannerText, splitBannerLabel } from "./MediaBannerText";

describe("splitBannerLabel", () => {
    it.each([
        ["179727626923648...mp4 (3.1 MB)", "179727626923648", "...mp4 (3.1 MB)", true],
        ["dance.mp4 (812 KB)", "dance", ".mp4 (812 KB)", false],
        ["clip (1).webm (2 MB)", "clip (1)", ".webm (2 MB)", false],
        ["Video (2 MB)", "Video", " (2 MB)", false],
    ])("splits %s", (label, head, tail, shortened) => {
        expect(splitBannerLabel(label)).toEqual({ head, tail, shortened });
    });

    it("keeps a label with nothing to cut whole", () => {
        expect(splitBannerLabel("photo.png")).toEqual({ head: "photo.png", tail: "", shortened: false });
        expect(splitBannerLabel(".mp4 (1 MB)")).toEqual({ head: ".mp4 (1 MB)", tail: "", shortened: false });
        expect(splitBannerLabel("Video")).toEqual({ head: "Video", tail: "", shortened: false });
    });
});

describe("<MediaBannerText />", () => {
    it("shows the whole label", () => {
        const { container } = render(<MediaBannerText label="179727626923648...mp4 (3.1 MB)" />);
        expect(container.textContent).toBe("179727626923648...mp4 (3.1 MB)");
    });
});
