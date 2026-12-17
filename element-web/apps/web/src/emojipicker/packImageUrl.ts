/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

/*
 * Haven: the URL to show a pack image (custom emoji or sticker) at a small size, keeping it moving
 * if it's animated: a plain thumbnail is a still. Used by the emoji picker, the quick reactions
 * (the right-click menu's row, and their settings), so they all show an image the same way.
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { mediaFromMxc } from "../customisations/Media";
import {
    ensurePackImageAnimatedChecked,
    getCachedPackImageAnimated,
    useAnimatedImageCacheVersion,
} from "../utils/PackImageAnimationCache";
import {
    ensureAnimatedThumbnailChecked,
    ensureAnimatedThumbnailSupportChecked,
    getAnimatedThumbnailUrl,
    getCachedAnimatedThumbnail,
    getCachedAnimatedThumbnailSupport,
    useAnimatedThumbnailSupportVersion,
} from "../utils/AnimatedThumbnailSupport";

/** A thumbnail sized for `size`, falling back to the original image if no thumbnail is available
 *  (e.g. an invalid mxc:// URL) rather than rendering nothing. */
export function thumbnailUrl(mxcUrl: string, client: MatrixClient, size: number): string | undefined {
    const media = mediaFromMxc(mxcUrl, client);
    return media.getSquareThumbnailHttp(size) ?? media.srcHttp ?? undefined;
}

/**
 * The URL for a pack image at `size`. Whether it's animated comes from the image's own
 * `org.matrix.msc4230.is_animated` when its pack says, otherwise from a check of the image itself
 * (PackImageAnimationCache: assumed still until that's done). An animated image gets a small
 * animated thumbnail where the homeserver is known to make them (AnimatedThumbnailSupport) and its
 * thumbnail of this image hasn't turned out to be a still, else the original; a still one a plain
 * thumbnail.
 */
export function packImageUrl(
    mxcUrl: string,
    client: MatrixClient,
    size: number,
    info?: { "org.matrix.msc4230.is_animated"?: boolean } | null,
): string | undefined {
    const persistedAnimated = info?.["org.matrix.msc4230.is_animated"];
    if (persistedAnimated === undefined) ensurePackImageAnimatedChecked(mxcUrl, client);
    const isAnimated = persistedAnimated ?? getCachedPackImageAnimated(mxcUrl) ?? false;
    if (!isAnimated) return thumbnailUrl(mxcUrl, client, size);
    ensureAnimatedThumbnailSupportChecked(mxcUrl, client);
    if (getCachedAnimatedThumbnailSupport(client.baseUrl)) {
        // Assumed animated until its own check says otherwise, as most are.
        ensureAnimatedThumbnailChecked(mxcUrl, client);
        if (getCachedAnimatedThumbnail(mxcUrl, client) !== false) return getAnimatedThumbnailUrl(mxcUrl, client, size);
    }
    return mediaFromMxc(mxcUrl, client).srcHttp ?? undefined;
}

/** Re-renders the component as the checks packImageUrl relies on finish. */
export function usePackImageUrlUpdates(): void {
    useAnimatedImageCacheVersion();
    useAnimatedThumbnailSupportVersion();
}
