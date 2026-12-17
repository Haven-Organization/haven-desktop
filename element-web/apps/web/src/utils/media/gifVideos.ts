/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { EventType, type MatrixEvent, MsgType } from "matrix-js-sdk/src/matrix";
import { type MediaEventContent, type VideoInfo } from "matrix-js-sdk/src/types";

import SettingsStore from "../../settings/SettingsStore";

/**
 * Haven: the longest a video with no sound can be and still show as a GIF. Nothing documents
 * where other apps draw this line (Discord only shows linked GIFs from GIF sites this way); half a
 * minute covers clips and reactions without catching real videos.
 */
export const GIF_MAX_DURATION_MS = 30_000;

type GifVideoInfo = VideoInfo & {
    /** Set by the mautrix bridges on a GIF they send as a video. */
    "fi.mau.gif"?: boolean;
};

/**
 * Whether each video file (by its mxc URL) turned out to be a GIF, so a tile shown again doesn't
 * show its controls first, and the lightbox can step through them.
 */
const gifVideos = new Map<string, boolean>();

/** The video file's mxc URL, which identifies it among the known GIF videos. */
export function gifVideoKey(event: MatrixEvent): string | undefined {
    const content = event.getContent<MediaEventContent>();
    return content.file?.url ?? content.url;
}

/** Whether the video file was found to be a GIF, or undefined when it hasn't been checked. */
export function knownGifVideo(key: string | undefined): boolean | undefined {
    return key ? gifVideos.get(key) : undefined;
}

/** Remember whether the video file is a GIF. */
export function rememberGifVideo(key: string | undefined, gif: boolean): void {
    if (key) gifVideos.set(key, gif);
}

/** The video's info, as the bridges send it. */
export function gifVideoInfo(event: MatrixEvent): GifVideoInfo | undefined {
    return event.getContent<MediaEventContent & { info?: GifVideoInfo }>().info;
}

/**
 * Whether a video could show as a GIF: the setting is on and it's no longer than
 * {@link GIF_MAX_DURATION_MS} as far as its event says.
 */
export function mayBeGifVideo(event: MatrixEvent): boolean {
    if (!SettingsStore.getValue("Haven.silentVideosAsGifs")) return false;
    const duration = gifVideoInfo(event)?.duration;
    return typeof duration !== "number" || duration <= GIF_MAX_DURATION_MS;
}

/**
 * Whether a video event is known to show as a GIF: a bridge marked it as one, or it was found to
 * be short with no sound.
 */
export function isGifVideoEvent(event: MatrixEvent): boolean {
    if (event.isRedacted() || event.getType() !== EventType.RoomMessage) return false;
    if (event.getContent().msgtype !== MsgType.Video) return false;
    if (!mayBeGifVideo(event)) return false;
    if (gifVideoInfo(event)?.["fi.mau.gif"] === true) return true;
    return knownGifVideo(gifVideoKey(event)) === true;
}
