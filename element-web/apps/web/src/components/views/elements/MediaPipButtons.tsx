/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useContext, useRef } from "react";
import classNames from "classnames";
import PopOutIcon from "@vector-im/compound-design-tokens/assets/web/icons/pop-out";

import { _t } from "../../../languageHandler";
import { MediaPipStore, type PipMediaSource, type PipPlayback, withOrigin } from "../../../stores/MediaPipStore";
import { PipOriginContext } from "../../../contexts/PipOriginContext";
import AccessibleButton from "./AccessibleButton";
import { useAutoPipVideo } from "../../../utils/autoPip";

/** What to hand to the picture-in-picture player: the video and where it was. */
export interface PipHandoff {
    source: PipMediaSource;
    playback?: PipPlayback;
}

/** A small screen with a smaller one in its corner: "picture in picture". */
export function PictureInPictureIcon({ width = 16, height = 16 }: { width?: number; height?: number }): JSX.Element {
    return (
        <svg width={width} height={height} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6h-2V5H5v14h6v2H5a2 2 0 0 1-2-2V5Z" />
            <rect x="13" y="13" width="9" height="8" rx="1.5" />
        </svg>
    );
}

/**
 * The state of an inline <video> to hand over. It plays on until the picture-in-picture copy can
 * take over from where it has got to, and is paused then (see PipPlayback.live). Null when it has
 * nothing loaded to hand over.
 */
export function handOffVideo(video: HTMLVideoElement | null | undefined, title: string): PipHandoff | null {
    const src = video?.currentSrc || video?.getAttribute("src");
    if (!video || !src || src.startsWith("data:")) return null;
    const playback: PipPlayback = {
        time: video.currentTime,
        muted: video.muted,
        volume: video.volume,
        live: { currentTime: () => video.currentTime, stop: () => video.pause() },
    };
    return { source: { kind: "video", src, title }, playback };
}

interface Props {
    /**
     * Called on click: what to play. Can wait for the file (one being decrypted), but not long: a
     * pop-out window can only open shortly after the click.
     */
    getHandoff: () => PipHandoff | null | Promise<PipHandoff | null>;
    /** Called once the media has been handed over, e.g. to stop an inline player. */
    onHandedOff?: () => void;
    /**
     * "overlay" (default): icon buttons in the video's top right corner, shown on hover. The video's
     * frame must be positioned (position: relative). "bar": labelled buttons, for a row of links
     * under a player such as RichEmbed's or an audio file's.
     */
    variant?: "overlay" | "bar";
    /** With variant "bar": "PiP" in place of "Picture in picture", for a row with little room. */
    short?: boolean;
    className?: string;
}

/**
 * Haven: "Picture in picture" and "Pop out" buttons for a video or audio file. They hand it over to
 * MediaPipStore, which plays it floating over the app or in a pop-out window.
 *
 * Clicks on them go no further: the message or post the media is in may open on a click, and a
 * reply's preview is a link, which the browser would otherwise follow.
 */
export function MediaPipButtons({
    getHandoff,
    onHandedOff,
    variant = "overlay",
    short = false,
    className,
}: Props): JSX.Element {
    const origin = useContext(PipOriginContext);
    const start = async (popOut: boolean): Promise<void> => {
        const handoff = await getHandoff();
        if (!handoff) return;
        onHandedOff?.();
        await MediaPipStore.instance.open(withOrigin(handoff.source, origin), handoff.playback, { popOut });
    };

    if (variant === "bar") {
        return (
            <>
                <button
                    type="button"
                    className={className}
                    title={short ? _t("media_pip|picture_in_picture") : undefined}
                    onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        void start(false);
                    }}
                >
                    <PictureInPictureIcon />
                    {short ? _t("media_pip|pip_short") : _t("media_pip|picture_in_picture")}
                </button>
                {MediaPipStore.canPopOut && (
                    <button
                        type="button"
                        className={className}
                        onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            void start(true);
                        }}
                    >
                        <PopOutIcon width="16" height="16" aria-hidden />
                        {_t("media_pip|pop_out")}
                    </button>
                )}
            </>
        );
    }

    return (
        <div
            className={classNames("mx_MediaPipButtons", className)}
            onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
            }}
            onKeyDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
        >
            <AccessibleButton
                className="mx_MediaPipButtons_button"
                title={_t("media_pip|picture_in_picture")}
                onClick={() => void start(false)}
            >
                <PictureInPictureIcon />
            </AccessibleButton>
            {MediaPipStore.canPopOut && (
                <AccessibleButton
                    className="mx_MediaPipButtons_button"
                    title={_t("media_pip|pop_out")}
                    onClick={() => void start(true)}
                >
                    <PopOutIcon width="16" height="16" />
                </AccessibleButton>
            )}
        </div>
    );
}

/**
 * Haven: MediaPipButtons for the <video> next to them in the same frame, for places with no ref to
 * the video. The video also moves to picture-in-picture on its own when the user scrolls away or
 * leaves, if they've set it to.
 */
export function SiblingVideoPipButtons({ title }: { title: string }): JSX.Element {
    const ref = useRef<HTMLSpanElement>(null);
    // Moves to picture-in-picture when the user scrolls away or leaves, if they've set it to.
    useAutoPipVideo(
        () => ref.current?.parentElement?.querySelector("video"),
        () => handOffVideo(ref.current?.parentElement?.querySelector("video"), title),
        title,
    );
    return (
        <span ref={ref} className="mx_MediaPipButtons_anchor">
            <MediaPipButtons
                getHandoff={() => handOffVideo(ref.current?.parentElement?.querySelector("video"), title)}
            />
        </span>
    );
}
