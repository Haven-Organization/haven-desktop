/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { describe, expect, it } from "vitest";

import { clampView, cropRect, initialView, MAX_ZOOM, minZoom, zoomView } from "./thumbnailFraming";

describe("thumbnail framing", () => {
    // A wide game screen.
    const wide = { width: 700, height: 400 };

    it("starts on the middle square, the short side filling the window", () => {
        const view = initialView(wide);
        expect(view).toEqual({ x: 350, y: 200, zoom: 1 });
        expect(cropRect(wide, view)).toEqual({ x: 150, y: 0, width: 400, height: 400 });
    });

    it("moves along the long side, but no further than its edge", () => {
        expect(cropRect(wide, clampView(wide, { x: 0, y: 200, zoom: 1 }))).toEqual({
            x: 0,
            y: 0,
            width: 400,
            height: 400,
        });
        expect(cropRect(wide, clampView(wide, { x: 9999, y: 9999, zoom: 1 }))).toEqual({
            x: 300,
            y: 0,
            width: 400,
            height: 400,
        });
    });

    it("zooms out as far as the whole picture, which is then the thumbnail", () => {
        expect(minZoom(wide)).toBeCloseTo(400 / 700);
        const out = zoomView(wide, initialView(wide), 0.01);
        expect(out.zoom).toBeCloseTo(400 / 700);
        // Nothing to move: the picture stays in the middle.
        expect(clampView(wide, { ...out, x: 0, y: 0 })).toEqual({ ...out, x: 350, y: 200 });
        const rect = cropRect(wide, out);
        expect(rect.x).toBeCloseTo(0);
        expect(rect.y).toBeCloseTo(0);
        expect(rect.width).toBeCloseTo(700);
        expect(rect.height).toBeCloseTo(400);
    });

    it("partway out, keeps the whole short side and a square's worth of the long one", () => {
        const view = clampView(wide, { x: 0, y: 200, zoom: 0.8 });
        const rect = cropRect(wide, view);
        expect(rect).toEqual({ x: 0, y: 0, width: 500, height: 400 });
    });

    it("zooms in no further than MAX_ZOOM", () => {
        const view = zoomView(wide, initialView(wide), 100);
        expect(view.zoom).toBe(MAX_ZOOM);
        expect(cropRect(wide, view)).toEqual({ x: 300, y: 150, width: 100, height: 100 });
    });
});
