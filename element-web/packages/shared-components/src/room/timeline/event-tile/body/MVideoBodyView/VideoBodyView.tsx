/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, {
    type CSSProperties,
    useRef,
    useState,
    type JSX,
    type KeyboardEvent,
    type MouseEventHandler,
    type PropsWithChildren,
    type ReactNode,
    type ReactEventHandler,
    type Ref,
} from "react";
import classNames from "classnames";
import { useMergeRefs } from "react-merge-refs";
import { FileErrorIcon, VisibilityOnIcon } from "@vector-im/compound-design-tokens/assets/web/icons";
import { InlineSpinner } from "@vector-im/compound-web";

import { type ViewModel, useViewModel } from "../../../../../core/viewmodel";
import { MediaBannerText } from "../MediaBanner/MediaBannerText";
import styles from "./VideoBodyView.module.css";

/**
 * Render states for the shared video body view.
 */
export const VideoBodyViewState = {
    ERROR: "ERROR",
    HIDDEN: "HIDDEN",
    LOADING: "LOADING",
    READY: "READY",
} as const;

export type VideoBodyViewState = (typeof VideoBodyViewState)[keyof typeof VideoBodyViewState];

export interface VideoBodyViewSnapshot {
    /**
     * The current render state of the component.
     */
    state: VideoBodyViewState;
    /**
     * Accessible label applied to the video element.
     */
    videoLabel?: string;
    /**
     * Title applied to the video element.
     */
    videoTitle?: string;
    /**
     * Label shown in the hidden-preview placeholder.
     */
    hiddenButtonLabel?: string;
    /**
     * Label rendered when media cannot be processed.
     */
    errorLabel?: string;
    /**
     * Optional width constraint for the media frame.
     */
    maxWidth?: number;
    /**
     * Optional height constraint for the media frame.
     */
    maxHeight?: number;
    /**
     * Optional aspect ratio for the media frame.
     */
    aspectRatio?: CSSProperties["aspectRatio"];
    /**
     * Video source URL.
     */
    src?: string;
    /**
     * Poster image URL.
     */
    poster?: string;
    /**
     * Preload mode for the video.
     */
    preload?: "none" | "metadata" | "auto";
    /**
     * Whether native controls are visible.
     */
    controls?: boolean;
    /**
     * Whether the video is muted.
     */
    muted?: boolean;
    /**
     * Whether the video should autoplay.
     */
    autoPlay?: boolean;
    /**
     * Haven: shown like a GIF: looping, with no controls or overlay.
     */
    gif?: boolean;
    /**
     * Haven: a GIF badge in the corner, while the video isn't playing.
     */
    gifLabel?: string;
    /**
     * Haven: plays only while the pointer is over it or it has focus, as a GIF does when GIFs
     * don't autoplay.
     */
    playOnHover?: boolean;
    /**
     * Haven: a GIF's file name and size, shown over it while hovered or focused, as on GIF images.
     */
    bannerLabel?: string;
}

export interface VideoBodyViewActions {
    /**
     * Invoked when the user chooses to reveal hidden media.
     */
    onPreviewClick?: MouseEventHandler<HTMLButtonElement>;
    /**
     * Invoked when the video starts playing.
     */
    onPlay?: ReactEventHandler<HTMLVideoElement>;
    /**
     * Haven: invoked once the video's length and tracks are known.
     */
    onLoadedMetadata?: ReactEventHandler<HTMLVideoElement>;
    /**
     * Haven: invoked when a GIF is clicked, or activated from the keyboard, to open it larger.
     */
    onGifClick?: MouseEventHandler<HTMLElement>;
}

export type VideoBodyViewModel = ViewModel<VideoBodyViewSnapshot, VideoBodyViewActions>;

interface VideoBodyViewProps {
    /**
     * View model providing render state and actions.
     */
    vm: VideoBodyViewModel;
    /**
     * Optional host CSS class.
     */
    className?: string;
    /**
     * Optional CSS class applied to the media frame container.
     */
    containerClassName?: string;
    /**
     * Optional ref to the rendered video element.
     */
    videoRef?: Ref<HTMLVideoElement>;
    /**
     * Optional supplemental content rendered after the video frame.
     */
    children?: PropsWithChildren["children"];
    /**
     * Haven: shown over the video, inside its frame (which is positioned), once it's ready - e.g.
     * picture-in-picture buttons.
     */
    overlay?: ReactNode;
}

/**
 * Renders the body of a video message with ready, hidden, loading, and error states.
 *
 * The media frame preserves layout while loading and can render
 * supplemental content such as a file body row after the video.
 */
export function VideoBodyView({
    vm,
    className,
    containerClassName,
    videoRef,
    children,
    overlay,
}: Readonly<VideoBodyViewProps>): JSX.Element {
    const {
        state,
        videoLabel,
        videoTitle,
        hiddenButtonLabel,
        errorLabel,
        maxWidth,
        maxHeight,
        aspectRatio,
        src,
        poster,
        preload,
        controls,
        muted,
        autoPlay,
        gif,
        gifLabel,
        playOnHover,
        bannerLabel,
    } = useViewModel(vm);

    // Haven: the video element, also handed to the caller's ref, for playing it on hover.
    const ownVideoRef = useRef<HTMLVideoElement | null>(null);
    const setVideoRef = useMergeRefs([ownVideoRef, videoRef]);
    const [hovered, setHovered] = useState(false);
    const startHover = (): void => {
        setHovered(true);
        if (!playOnHover) return;
        void ownVideoRef.current?.play().catch(() => {});
    };
    const endHover = (): void => {
        setHovered(false);
        if (!playOnHover) return;
        const video = ownVideoRef.current;
        if (!video) return;
        video.pause();
        video.currentTime = 0;
    };

    // Haven: Enter or Space opens a focused GIF, as a click does.
    const onGifKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.currentTarget.click();
    };

    const rootClassName = classNames(className, styles.root);
    const resolvedContainerClassName = classNames(containerClassName, styles.container);

    // Reserve the media box on the container itself so the timeline doesn't jump
    // while the video element or loading state is still settling.
    const resolvedWidth = maxWidth === undefined ? undefined : `min(100%, ${maxWidth}px)`;
    const containerStyle: CSSProperties = {
        width: resolvedWidth,
        maxWidth,
        maxHeight,
        aspectRatio,
    };

    if (state === VideoBodyViewState.ERROR) {
        return (
            <span className={classNames(rootClassName, styles.error)}>
                <FileErrorIcon width="16" height="16" />
                {errorLabel}
            </span>
        );
    }

    if (state === VideoBodyViewState.HIDDEN) {
        return (
            <span className={rootClassName}>
                <div className={resolvedContainerClassName} style={containerStyle}>
                    <button type="button" onClick={vm.onPreviewClick} className={styles.hiddenButton}>
                        <div className={styles.hiddenButtonContent}>
                            <VisibilityOnIcon />
                            <span>{hiddenButtonLabel}</span>
                        </div>
                    </button>
                </div>
            </span>
        );
    }

    if (state === VideoBodyViewState.LOADING) {
        return (
            <span className={rootClassName}>
                <div className={resolvedContainerClassName} style={containerStyle}>
                    <div className={styles.loadingContainer}>
                        <InlineSpinner aria-label="Loading..." role="progressbar" />
                    </div>
                </div>
            </span>
        );
    }

    // Haven: without a size in the event there's no aspect ratio to reserve, so let the video take
    // its own shape (from the poster, then the video) within the max size. A fixed box cropped
    // portrait videos, controls included.
    const unsized = aspectRatio === undefined;
    const readyContainerStyle: CSSProperties = unsized ? { maxWidth, maxHeight } : containerStyle;

    return (
        <span className={rootClassName}>
            <div
                className={classNames(resolvedContainerClassName, unsized && styles.unsized, gif && styles.gif)}
                style={readyContainerStyle}
                data-video-body-mask-target=""
                role={gif ? "button" : undefined}
                aria-label={gif ? videoLabel : undefined}
                tabIndex={gif ? 0 : undefined}
                onClick={gif ? vm.onGifClick : undefined}
                onKeyDown={gif ? onGifKeyDown : undefined}
                onMouseEnter={startHover}
                onMouseLeave={endHover}
                onFocus={startHover}
                onBlur={endHover}
            >
                {/* Captions will be supplied from app-side data once the VM wiring is in place. */}
                <video
                    className={styles.video}
                    ref={setVideoRef}
                    src={src}
                    aria-label={videoLabel}
                    title={videoTitle}
                    controls={controls}
                    controlsList="nodownload"
                    crossOrigin="anonymous"
                    preload={preload}
                    muted={muted}
                    autoPlay={autoPlay}
                    loop={gif}
                    disablePictureInPicture={gif}
                    poster={poster}
                    onPlay={vm.onPlay}
                    onLoadedMetadata={vm.onLoadedMetadata}
                />
                {gifLabel && !hovered && <p className={styles.gifLabel}>{gifLabel}</p>}
                {gif && bannerLabel && hovered && (
                    <span className={styles.banner}>
                        <MediaBannerText label={bannerLabel} />
                    </span>
                )}
                {!gif && overlay}
            </div>
            {children}
        </span>
    );
}
