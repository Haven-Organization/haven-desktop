/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { decode } from "blurhash";
import { type ComponentProps, type MouseEvent, type RefObject, type SyntheticEvent } from "react";
import { logger } from "matrix-js-sdk/src/logger";
import { type MatrixEvent } from "matrix-js-sdk/src/matrix";
import { type MediaEventContent, type VideoInfo } from "matrix-js-sdk/src/types";
import {
    BaseViewModel,
    VideoBodyViewState,
    type VideoBodyViewModel as VideoBodyViewModelInterface,
    type VideoBodyViewSnapshot,
} from "@element-hq/web-shared-components";

import { _t } from "../../languageHandler";
import Modal from "../../Modal";
import NavigableImageViewDialog from "../../components/views/messages/NavigableImageViewDialog";
import { TimelineRenderingType } from "../../contexts/RoomContext";
import { presentableTextForFile } from "../../utils/FileUtils";
import { type RoomPermalinkCreator } from "../../utils/permalinks/Permalinks";
import SettingsStore from "../../settings/SettingsStore";
import { mediaFromContent } from "../../customisations/Media";
import { BLURHASH_FIELD } from "../../utils/image-media";
import { type ImageSize, suggestedSize as suggestedVideoSize } from "../../settings/enums/ImageSize";
import { type MediaEventHelper } from "../../utils/MediaEventHelper";
import {
    GIF_MAX_DURATION_MS,
    gifVideoInfo,
    gifVideoKey,
    knownGifVideo,
    mayBeGifVideo,
    rememberGifVideo,
} from "../../utils/media/gifVideos";

export interface VideoBodyViewModelProps {
    /**
     * Video event being rendered.
     */
    mxEvent: MatrixEvent;
    /**
     * Helper for resolving encrypted and unencrypted media sources.
     */
    mediaEventHelper?: MediaEventHelper;
    /**
     * Whether the video is being rendered for export instead of live playback.
     */
    forExport?: boolean;
    /**
     * Whether playback controls and autoplay should be disabled.
     */
    inhibitInteraction?: boolean;
    /**
     * Whether the media should currently be shown instead of the preview button.
     */
    mediaVisible: boolean;
    /**
     * Callback invoked when the hidden-media preview is revealed.
     */
    onPreviewClick?: () => void;
    /**
     * Ref to the underlying video element used for replay after lazy decryption.
     */
    videoRef: RefObject<HTMLVideoElement | null>;
    /**
     * Haven: where the video is shown, which decides whether a GIF shows its file name on hover.
     */
    timelineRenderingType?: TimelineRenderingType;
    /**
     * Haven: creates permalinks for the lightbox a GIF opens in.
     */
    permalinkCreator?: RoomPermalinkCreator;
}

interface InternalState {
    /**
     * Decrypted playable media URL for encrypted videos.
     */
    decryptedUrl: string | null;
    /**
     * Decrypted thumbnail URL for encrypted videos.
     */
    decryptedThumbnailUrl: string | null;
    /**
     * Decrypted media blob cached for download or replay.
     */
    decryptedBlob: Blob | null;
    /**
     * Last media-processing error, if any (download/decrypt failures - happen before playback
     * ever starts).
     */
    error: unknown | null;
    /**
     * Whether an on-demand media fetch is in progress.
     */
    fetchingData: boolean;
    /**
     * Whether the blurhash poster is being shown while the real poster loads.
     */
    posterLoading: boolean;
    /**
     * Data URL generated from the blurhash placeholder.
     */
    blurhashUrl: string | null;
    /**
     * Current media sizing preference from settings.
     */
    imageSize: ImageSize;
    /**
     * Haven: whether the video turned out to be short with no sound, so it shows as a GIF. Null
     * until its metadata has loaded and been checked.
     */
    gif: boolean | null;
}

type VideoInfoWithBlurhash = VideoInfo & {
    [BLURHASH_FIELD]?: string;
};

/**
 * Haven: the largest encrypted video decrypted up front, without the user pressing play, to check
 * whether it's a GIF.
 */
const GIF_MAX_EAGER_DECRYPT_BYTES = 20 * 1024 * 1024;

/**
 * Haven: whether a loaded video has a sound track, or undefined when the browser can't tell.
 * Chromium tells through captureStream, which works here as the media is loaded with CORS (or
 * from a blob: URL).
 */
function videoHasAudio(video: HTMLVideoElement): boolean | undefined {
    const media = video as HTMLVideoElement & {
        mozHasAudio?: boolean;
        audioTracks?: { length: number };
        captureStream?: () => MediaStream;
    };
    if (typeof media.mozHasAudio === "boolean") return media.mozHasAudio;
    if (media.audioTracks) return media.audioTracks.length > 0;
    if (typeof media.captureStream !== "function") return undefined;
    try {
        const stream = media.captureStream();
        const hasAudio = stream.getAudioTracks().length > 0;
        for (const track of stream.getTracks()) track.stop();
        return hasAudio;
    } catch {
        return undefined;
    }
}

/**
 * View model for the video message body, encapsulating media-loading and playback state.
 */
export class VideoBodyViewModel
    extends BaseViewModel<VideoBodyViewSnapshot, VideoBodyViewModelProps>
    implements VideoBodyViewModelInterface
{
    private state: InternalState;

    public constructor(props: VideoBodyViewModelProps) {
        const initialState = VideoBodyViewModel.createInitialState();
        super(props, VideoBodyViewModel.computeSnapshot(props, initialState));
        this.state = initialState;

        const imageSizeWatcherRef = SettingsStore.watchSetting("Images.size", null, (_s, _r, _l, _nvl, value) => {
            this.setImageSize(value!);
        });
        this.disposables.track(() => SettingsStore.unwatchSetting(imageSizeWatcherRef));
    }

    public loadInitialMediaIfVisible(): void {
        if (this.props.mediaVisible) {
            void this.downloadVideo();
        }
    }

    private static createInitialState(): InternalState {
        return {
            fetchingData: false,
            decryptedUrl: null,
            decryptedThumbnailUrl: null,
            decryptedBlob: null,
            error: null,
            posterLoading: false,
            blurhashUrl: null,
            imageSize: SettingsStore.getValue("Images.size"),
            gif: null,
        };
    }

    /**
     * Haven: whether the video could show as a GIF: it's played here and {@link mayBeGifVideo}
     * says so.
     */
    private static mayBeGif(props: VideoBodyViewModelProps): boolean {
        if (props.forExport || props.inhibitInteraction) return false;
        return mayBeGifVideo(props.mxEvent);
    }

    /** Haven: whether the video shows as a GIF, as far as is known so far. */
    private static isGif(props: VideoBodyViewModelProps, state: InternalState): boolean {
        if (!VideoBodyViewModel.mayBeGif(props)) return false;
        if (gifVideoInfo(props.mxEvent)?.["fi.mau.gif"] === true) return true;
        return state.gif ?? knownGifVideo(gifVideoKey(props.mxEvent)) ?? false;
    }

    /** Haven: as on images, the file name isn't shown on hover in the threads and files lists. */
    private static shouldShowBanner(timelineRenderingType: TimelineRenderingType | undefined): boolean {
        return (
            timelineRenderingType !== TimelineRenderingType.ThreadsList &&
            timelineRenderingType !== TimelineRenderingType.File
        );
    }

    /**
     * Haven: whether an encrypted video is decrypted straight away, without waiting for play, to
     * check whether it's a GIF (or to play it as one).
     */
    private static decryptForGif(props: VideoBodyViewModelProps, state: InternalState): boolean {
        if (!VideoBodyViewModel.mayBeGif(props)) return false;
        if (state.gif === false || knownGifVideo(gifVideoKey(props.mxEvent)) === false) return false;
        const info = props.mxEvent.getContent<MediaEventContent & { info?: VideoInfoWithBlurhash }>().info;
        // Needs to know it's short and small before downloading it unasked.
        return (
            typeof info?.duration === "number" &&
            typeof info.size === "number" &&
            info.size <= GIF_MAX_EAGER_DECRYPT_BYTES
        );
    }

    /**
     * Derive the aspect ratio for the video frame from the event metadata, when available.
     */
    private static getAspectRatio(mxEvent: MatrixEvent): string | undefined {
        const { w, h } = mxEvent.getContent<MediaEventContent & { info: VideoInfoWithBlurhash }>().info ?? {};
        if (!w || !h) {
            return undefined;
        }

        return `${w}/${h}`;
    }

    /**
     * Compute the rendered video dimensions from the event metadata and current image-size setting.
     */
    private static getDimensions(mxEvent: MatrixEvent, imageSize: ImageSize): Required<{ w?: number; h?: number }> {
        const { w, h } = mxEvent.getContent<MediaEventContent & { info: VideoInfoWithBlurhash }>().info ?? {};
        return suggestedVideoSize(imageSize, { w, h });
    }

    /**
     * Resolve the current playable video source URL for the event.
     */
    private static getContentUrl(props: VideoBodyViewModelProps, state: InternalState): string | undefined {
        const content = props.mxEvent.getContent<MediaEventContent>();
        if (props.forExport) {
            return content.file?.url ?? content.url;
        }

        const media = mediaFromContent(content);
        if (media.isEncrypted) {
            return state.decryptedUrl ?? undefined;
        }

        return media.srcHttp ?? undefined;
    }

    /**
     * Resolve the best thumbnail or poster URL for the current video state.
     */
    private static getThumbnailUrl(props: VideoBodyViewModelProps, state: InternalState): string | null {
        if (props.forExport) {
            return null;
        }

        const content = props.mxEvent.getContent<MediaEventContent>();
        const media = mediaFromContent(content);

        if (media.isEncrypted && state.decryptedThumbnailUrl) {
            return state.decryptedThumbnailUrl;
        }
        if (state.posterLoading) {
            return state.blurhashUrl;
        }
        if (media.hasThumbnail) {
            return media.thumbnailHttp;
        }

        return null;
    }

    private static computeSnapshot(props: VideoBodyViewModelProps, state: InternalState): VideoBodyViewSnapshot {
        const content = props.mxEvent.getContent<MediaEventContent>();
        const autoplay = !props.inhibitInteraction && SettingsStore.getValue("autoplayVideo");
        const aspectRatio = VideoBodyViewModel.getAspectRatio(props.mxEvent);
        const { w: maxWidth, h: maxHeight } = VideoBodyViewModel.getDimensions(props.mxEvent, state.imageSize);

        if (state.error !== null) {
            return {
                state: VideoBodyViewState.ERROR,
                errorLabel: _t("timeline|m.video|error_decrypting"),
                maxWidth,
                maxHeight,
                aspectRatio,
            };
        }

        if (!props.mediaVisible) {
            return {
                state: VideoBodyViewState.HIDDEN,
                hiddenButtonLabel: _t("timeline|m.video|show_video"),
                maxWidth,
                maxHeight,
                aspectRatio,
            };
        }

        if (
            !props.forExport &&
            content.file !== undefined &&
            state.decryptedUrl === null &&
            (autoplay || VideoBodyViewModel.decryptForGif(props, state))
        ) {
            return {
                state: VideoBodyViewState.LOADING,
                maxWidth,
                maxHeight,
                aspectRatio,
            };
        }

        const thumbnailUrl = VideoBodyViewModel.getThumbnailUrl(props, state);
        let preload: VideoBodyViewSnapshot["preload"] = "metadata";
        let poster: string | undefined;
        if (content.info && thumbnailUrl) {
            preload = "none";
            poster = thumbnailUrl;
        }

        // Haven: a short video with no sound shows as a GIF (see onLoadedMetadata).
        if (VideoBodyViewModel.isGif(props, state)) {
            const autoplayGifs = !!SettingsStore.getValue("autoplayGifs");
            return {
                state: VideoBodyViewState.READY,
                videoLabel: content.body,
                maxWidth,
                maxHeight,
                aspectRatio,
                src: VideoBodyViewModel.getContentUrl(props, state),
                poster,
                preload: autoplayGifs ? "auto" : poster ? "none" : "metadata",
                controls: false,
                muted: true,
                autoPlay: autoplayGifs,
                gif: true,
                gifLabel: autoplayGifs ? undefined : "GIF",
                playOnHover: !autoplayGifs,
                // As on GIF images: the file name shows on hover, and a click opens the lightbox.
                bannerLabel: VideoBodyViewModel.shouldShowBanner(props.timelineRenderingType)
                    ? presentableTextForFile(content, _t("common|video"), true, true)
                    : undefined,
            };
        }
        const src = VideoBodyViewModel.getContentUrl(props, state);
        // Haven: one that may be a GIF loads its metadata to find out. Not from the placeholder of an
        // encrypted video that isn't decrypted yet: loading that fails, which disables the play button.
        if (VideoBodyViewModel.mayBeGif(props) && state.gif === null && !src?.startsWith("data:")) {
            preload = "metadata";
        }

        return {
            state: VideoBodyViewState.READY,
            videoLabel: content.body,
            videoTitle: content.body,
            maxWidth,
            maxHeight,
            aspectRatio,
            src,
            poster,
            preload,
            controls: !props.inhibitInteraction,
            muted: autoplay,
            autoPlay: autoplay,
        };
    }

    private updateSnapshotFromState(): void {
        this.snapshot.set(VideoBodyViewModel.computeSnapshot(this.props, this.state));
    }

    private hasContentUrl(): boolean {
        const url = VideoBodyViewModel.getContentUrl(this.props, this.state);
        return !!url && !url.startsWith("data:");
    }

    private setImageSize(imageSize: ImageSize): void {
        if (this.state.imageSize === imageSize) {
            return;
        }

        this.state = {
            ...this.state,
            imageSize,
        };
        this.updateSnapshotFromState();
    }

    private resetMediaState(): void {
        this.state = {
            ...this.state,
            decryptedUrl: null,
            decryptedThumbnailUrl: null,
            decryptedBlob: null,
            error: null,
            fetchingData: false,
            posterLoading: false,
            blurhashUrl: null,
            gif: null,
        };
    }

    private loadBlurhash(): void {
        const info = this.props.mxEvent.getContent<MediaEventContent & { info: VideoInfoWithBlurhash }>().info;
        const blurhash = info?.[BLURHASH_FIELD];
        if (!blurhash) {
            return;
        }

        const canvas = document.createElement("canvas");
        const { w: width, h: height } = VideoBodyViewModel.getDimensions(this.props.mxEvent, this.state.imageSize);

        canvas.width = width;
        canvas.height = height;

        const pixels = decode(blurhash, width, height);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
            return;
        }

        const imgData = ctx.createImageData(width, height);
        imgData.data.set(pixels);
        ctx.putImageData(imgData, 0, 0);

        this.state = {
            ...this.state,
            blurhashUrl: canvas.toDataURL(),
            posterLoading: true,
        };
        this.updateSnapshotFromState();

        const media = mediaFromContent(this.props.mxEvent.getContent<MediaEventContent>());
        if (!media.hasThumbnail || !media.thumbnailHttp) {
            return;
        }

        const currentEvent = this.props.mxEvent;
        const image = new Image();
        image.onload = (): void => {
            if (this.isDisposed || currentEvent !== this.props.mxEvent || !this.state.posterLoading) {
                return;
            }

            this.state = {
                ...this.state,
                posterLoading: false,
            };
            this.updateSnapshotFromState();
        };
        image.src = media.thumbnailHttp;
    }

    private async downloadVideo(): Promise<void> {
        try {
            this.loadBlurhash();
        } catch (error) {
            logger.error("Failed to load blurhash", error);
        }

        if (!this.props.mediaEventHelper?.media.isEncrypted || this.state.decryptedUrl !== null) {
            return;
        }

        const currentEvent = this.props.mxEvent;
        const currentHelper = this.props.mediaEventHelper;
        try {
            const autoplay = !this.props.inhibitInteraction && SettingsStore.getValue("autoplayVideo");
            const thumbnailUrl = await currentHelper.thumbnailUrl.value;

            if (
                this.isDisposed ||
                currentEvent !== this.props.mxEvent ||
                currentHelper !== this.props.mediaEventHelper
            ) {
                return;
            }

            if (autoplay || VideoBodyViewModel.decryptForGif(this.props, this.state)) {
                logger.log("Preloading video");
                this.state = {
                    ...this.state,
                    decryptedUrl: await currentHelper.sourceUrl.value,
                    decryptedThumbnailUrl: thumbnailUrl,
                    decryptedBlob: await currentHelper.sourceBlob.value,
                };
            } else {
                logger.log("NOT preloading video");
                const content = currentEvent.getContent<MediaEventContent>();
                let mimetype = content.info?.mimetype ?? "application/octet-stream";
                if (mimetype === "video/quicktime") {
                    mimetype = "video/mp4";
                }

                this.state = {
                    ...this.state,
                    decryptedUrl: `data:${mimetype},`,
                    decryptedThumbnailUrl: thumbnailUrl || `data:${mimetype},`,
                    decryptedBlob: null,
                };
            }

            this.updateSnapshotFromState();
        } catch (error) {
            if (
                this.isDisposed ||
                currentEvent !== this.props.mxEvent ||
                currentHelper !== this.props.mediaEventHelper
            ) {
                return;
            }

            logger.warn("Unable to decrypt attachment: ", error);
            this.state = {
                ...this.state,
                error,
            };
            this.updateSnapshotFromState();
        }
    }

    public setEvent(mxEvent: MatrixEvent, mediaEventHelper?: MediaEventHelper): void {
        if (this.props.mxEvent === mxEvent && this.props.mediaEventHelper === mediaEventHelper) {
            return;
        }

        this.props = {
            ...this.props,
            mxEvent,
            mediaEventHelper,
        };
        this.resetMediaState();
        this.updateSnapshotFromState();

        if (this.props.mediaVisible) {
            void this.downloadVideo();
        }
    }

    public setForExport(forExport?: boolean): void {
        if (this.props.forExport === forExport) {
            return;
        }

        this.props = {
            ...this.props,
            forExport,
        };
        this.updateSnapshotFromState();
    }

    public setInhibitInteraction(inhibitInteraction?: boolean): void {
        if (this.props.inhibitInteraction === inhibitInteraction) {
            return;
        }

        this.props = {
            ...this.props,
            inhibitInteraction,
        };
        this.updateSnapshotFromState();
    }

    public setMediaVisible(mediaVisible: boolean): void {
        if (this.props.mediaVisible === mediaVisible) {
            return;
        }

        this.props = {
            ...this.props,
            mediaVisible,
        };
        this.updateSnapshotFromState();

        if (mediaVisible) {
            void this.downloadVideo();
        }
    }

    public setOnPreviewClick(onPreviewClick?: () => void): void {
        if (this.props.onPreviewClick === onPreviewClick) {
            return;
        }

        this.props = {
            ...this.props,
            onPreviewClick,
        };
    }

    public onPreviewClick = (): void => {
        this.props.onPreviewClick?.();
    };

    /**
     * Haven: once the video's length and tracks are known, shows it as a GIF if it's short with
     * no sound.
     */
    public onLoadedMetadata = (event: SyntheticEvent<HTMLVideoElement>): void => {
        const video = event.currentTarget;
        if (!VideoBodyViewModel.mayBeGif(this.props) || this.state.gif !== null) return;
        if (!video.currentSrc || video.currentSrc.startsWith("data:")) return;

        const short = Number.isFinite(video.duration) && video.duration * 1000 <= GIF_MAX_DURATION_MS;
        const gif = short && videoHasAudio(video) === false;
        rememberGifVideo(gifVideoKey(this.props.mxEvent), gif);
        this.state = { ...this.state, gif };
        this.updateSnapshotFromState();

        // Already on the page, so it doesn't autoplay on its own.
        if (gif && SettingsStore.getValue("autoplayGifs") && video.paused) {
            video.muted = true;
            video.play().catch(() => {});
        }
    };

    /**
     * Haven: opens a GIF video in the lightbox, as clicking a GIF image does.
     */
    public onGifClick = (event: MouseEvent<HTMLElement>): void => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey) return;
        if (!VideoBodyViewModel.isGif(this.props, this.state)) return;
        // In a reply card, a click goes on to its link, to the message replied to.
        if ((event.currentTarget as HTMLElement | undefined)?.closest("a[href]")) return;
        event.preventDefault();

        let thumbnailInfo: ComponentProps<typeof NavigableImageViewDialog>["thumbnailInfo"];
        const video = this.props.videoRef.current;
        if (video) {
            const rect = video.getBoundingClientRect();
            thumbnailInfo = { width: rect.width, height: rect.height, positionX: rect.x, positionY: rect.y };
        }

        const params: Omit<ComponentProps<typeof NavigableImageViewDialog>, "onFinished"> = {
            initialEvent: this.props.mxEvent,
            permalinkCreator: this.props.permalinkCreator,
            thumbnailInfo,
            // An encrypted video not decrypted yet is decrypted by the lightbox.
            initialSrc: VideoBodyViewModel.getContentUrl(this.props, this.state) ?? "",
        };
        Modal.createDialog(NavigableImageViewDialog, params, "mx_Dialog_lightbox", undefined, true);
    };

    public onPlay = async (): Promise<void> => {
        if (this.hasContentUrl() || this.state.fetchingData || this.state.error !== null) {
            return;
        }

        this.state = {
            ...this.state,
            fetchingData: true,
        };

        if (!this.props.mediaEventHelper?.media.isEncrypted) {
            this.state = {
                ...this.state,
                error: "No file given in content",
                fetchingData: false,
            };
            this.updateSnapshotFromState();
            return;
        }

        const currentEvent = this.props.mxEvent;
        const currentHelper = this.props.mediaEventHelper;

        try {
            const decryptedUrl = await currentHelper.sourceUrl.value;
            const decryptedBlob = await currentHelper.sourceBlob.value;

            if (
                this.isDisposed ||
                currentEvent !== this.props.mxEvent ||
                currentHelper !== this.props.mediaEventHelper
            ) {
                return;
            }

            this.state = {
                ...this.state,
                decryptedUrl,
                decryptedBlob,
                fetchingData: false,
            };
            this.updateSnapshotFromState();
            // Haven: `updateSnapshotFromState` only queues the re-render that will give the real
            // <video> element its actual `src` - React hasn't committed that to the DOM yet at
            // this point in the synchronous call stack. Calling `play()` immediately here used to
            // run it against whatever `src` the element still actually had (the lazy-load
            // placeholder `data:` URL from `downloadVideo`'s "NOT preloading" branch), which is
            // invalid and fails outright - confirmed live against a real encrypted video whose
            // content, decrypted and checked by hand, was itself entirely valid. Deferring to the
            // next animation frame - after the browser has painted the pending commit - lets this
            // call land on the real `src` instead.
            requestAnimationFrame(() => {
                if (this.isDisposed || currentEvent !== this.props.mxEvent) return;
                void this.props.videoRef.current?.play();
            });
        } catch (error) {
            if (
                this.isDisposed ||
                currentEvent !== this.props.mxEvent ||
                currentHelper !== this.props.mediaEventHelper
            ) {
                return;
            }

            logger.warn("Unable to decrypt attachment: ", error);
            this.state = {
                ...this.state,
                error,
                fetchingData: false,
            };
            this.updateSnapshotFromState();
        }
    };
}
