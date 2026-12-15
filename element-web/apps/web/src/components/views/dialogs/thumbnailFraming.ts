/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

/*
 * Haven: the square window FlashThumbnailPicker shows onto a picture, which the user moves and
 * zooms to choose the part sent as the thumbnail. All sizes are in the picture's own pixels.
 */

/** The picture's size. */
export interface PictureSize {
    width: number;
    height: number;
}

/**
 * Where the window is: its middle, and how far in it's zoomed. At zoom 1 the picture's short side
 * just fills the window, at its least the whole picture shows.
 */
export interface ThumbnailView {
    x: number;
    y: number;
    zoom: number;
}

/** How far in the window zooms, past the short side filling it. */
export const MAX_ZOOM = 4;
/** One press of a zoom button. */
export const ZOOM_STEP = 1.25;

/** The zoom at which the whole picture shows. */
export function minZoom({ width, height }: PictureSize): number {
    return Math.min(width, height) / Math.max(width, height);
}

/** How many of the picture's pixels the window is across. */
export function windowSide(size: PictureSize, view: ThumbnailView): number {
    return Math.min(size.width, size.height) / view.zoom;
}

/** The view first shown: the middle of the picture, its short side filling the window. */
export function initialView(size: PictureSize): ThumbnailView {
    return { x: size.width / 2, y: size.height / 2, zoom: 1 };
}

/**
 * `view` kept on the picture: zoomed no further than it goes, and moved back where the window would
 * show past the picture's edge. Along a side shorter than the window, the picture stays in the middle.
 */
export function clampView(size: PictureSize, view: ThumbnailView): ThumbnailView {
    const zoom = Math.min(MAX_ZOOM, Math.max(minZoom(size), view.zoom));
    const side = Math.min(size.width, size.height) / zoom;
    const along = (middle: number, length: number): number =>
        side >= length ? length / 2 : Math.min(length - side / 2, Math.max(side / 2, middle));
    return { x: along(view.x, size.width), y: along(view.y, size.height), zoom };
}

/** `view` zoomed by `factor`, about its middle. */
export function zoomView(size: PictureSize, view: ThumbnailView, factor: number): ThumbnailView {
    return clampView(size, { ...view, zoom: view.zoom * factor });
}

/** The part of the picture inside the window: a square, or the whole picture's width or height. */
export function cropRect(
    size: PictureSize,
    view: ThumbnailView,
): { x: number; y: number; width: number; height: number } {
    const side = windowSide(size, view);
    const x = Math.max(0, view.x - side / 2);
    const y = Math.max(0, view.y - side / 2);
    return {
        x,
        y,
        width: Math.min(size.width, view.x + side / 2) - x,
        height: Math.min(size.height, view.y + side / 2) - y,
    };
}
