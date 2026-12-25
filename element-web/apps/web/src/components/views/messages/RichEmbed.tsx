/*
 * Haven: rich embeds for links.
 *
 * Shows a link to YouTube, Twitch, X, or straight to an image or video file inline, so it can be
 * played or seen without leaving the app. Used by the room timeline and the Social app.
 *
 * When the server has a preview of the link (a title or description), the preview shows first,
 * with an Embed button and an "Always embed <site> links" checkbox. Embedding with the box ticked
 * remembers the site in account data, and that site's links embed right away from then on. Links
 * with no preview embed right away.
 */

import React, {
    type JSX,
    type MutableRefObject,
    type ReactNode,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import { type IPreviewUrlResponse } from "matrix-js-sdk/src/matrix";
import { logger as rootLogger } from "matrix-js-sdk/src/logger";
import { Button } from "@vector-im/compound-web";
import PlayIcon from "@vector-im/compound-design-tokens/assets/web/icons/play-solid";
import CloseIcon from "@vector-im/compound-design-tokens/assets/web/icons/close";
import PopOutIcon from "@vector-im/compound-design-tokens/assets/web/icons/pop-out";
import classNames from "classnames";

import { _t } from "../../../languageHandler";
import { useMatrixClientContext } from "../../../contexts/MatrixClientContext";
import { useSettingValue } from "../../../hooks/useSettings";
import { useTheme } from "../../../hooks/useTheme";
import SettingsStore from "../../../settings/SettingsStore";
import { SettingLevel } from "../../../settings/SettingLevel";
import { getCustomTheme } from "../../../theme";
import Modal from "../../../Modal";
import ImageView from "../elements/ImageView";
import {
    EMBED_IFRAME_ALLOW,
    EMBED_IFRAME_SANDBOX,
    getRichEmbedTarget,
    hasPreviewText,
    previewFitsTarget,
    previewImageOnly,
    type RichEmbedTarget,
} from "../../../utils/richEmbeds";
import { YouTubeTimeTracker, youtubeEmbedSrc } from "../../../utils/youtubePlayerTime";
import { MediaPipButtons, type PipHandoff, handOffVideo } from "../elements/MediaPipButtons";
import { type PipMediaSource } from "../../../stores/MediaPipStore";
import { useAutoPip, useAutoPipVideo, withoutAutoPip } from "../../../utils/autoPip";

const X_ORIGIN = "https://platform.twitter.com";

const logger = rootLogger.getChild("RichEmbed");

function isDarkTheme(theme: string): boolean {
    // Settings mocked wholesale in tests can hand back a non-string here.
    if (typeof theme !== "string") return false;
    if (theme.startsWith("custom-")) {
        try {
            return !!getCustomTheme(theme.slice("custom-".length)).is_dark;
        } catch {
            return false;
        }
    }
    return theme.startsWith("dark");
}

/**
 * A function giving how to embed a link, or null when it can't be embedded or rich embeds are
 * turned off.
 */
export function useRichEmbedResolver(): (url: string | null | undefined) => RichEmbedTarget | null {
    const enabled = useSettingValue("Haven.richEmbeds");
    const { effectiveTheme } = useTheme();
    const dark = isDarkTheme(effectiveTheme);
    return useCallback(
        (url) => {
            if (!enabled || !url) return null;
            return getRichEmbedTarget(url, { parentHost: window.location.hostname, dark });
        },
        [enabled, dark],
    );
}

/** How to embed a link, or null when it can't be embedded or rich embeds are turned off. */
export function useRichEmbedTarget(url: string | null | undefined): RichEmbedTarget | null {
    const resolve = useRichEmbedResolver();
    return useMemo(() => resolve(url), [resolve, url]);
}

/** Whether links to this site always embed. */
export function useAlwaysEmbedSite(siteKey: string): [boolean, (always: boolean) => void] {
    const sites = useSettingValue("Haven.alwaysEmbedSites");
    const always = Array.isArray(sites) && sites.includes(siteKey);
    const setAlways = useCallback(
        (value: boolean) => {
            const current = SettingsStore.getValue("Haven.alwaysEmbedSites");
            const list = Array.isArray(current) ? current.filter((s) => s !== siteKey) : [];
            if (value) list.push(siteKey);
            SettingsStore.setValue("Haven.alwaysEmbedSites", null, SettingLevel.ACCOUNT, list).catch((e) =>
                logger.warn("Failed to save always-embedded sites", e),
            );
        },
        [siteKey],
    );
    return [always, setAlways];
}

type PreviewState = IPreviewUrlResponse | null | undefined;

/** The server's preview of a link: undefined while loading, null when there is none. */
function useServerPreview(url: string, ts: number, allowed: boolean): PreviewState {
    const client = useMatrixClientContext();
    const [preview, setPreview] = useState<PreviewState>(allowed ? undefined : null);
    useEffect(() => {
        if (!allowed) {
            setPreview(null);
            return;
        }
        let active = true;
        setPreview(undefined);
        client
            .getUrlPreview(url, ts)
            .then((data) => active && setPreview(data ?? null))
            .catch(() => active && setPreview(null));
        return () => {
            active = false;
        };
    }, [client, url, ts, allowed]);
    return preview;
}

export interface RichEmbedProps {
    /** The link. */
    url: string;
    /** How to embed it, from useRichEmbedTarget. */
    target: RichEmbedTarget;
    /** The event's timestamp, which the server's preview is looked up by. */
    ts: number;
    /** False where the link mustn't be sent to the server for a preview (encrypted rooms on bundled previews only). */
    allowServerPreview?: boolean;
    /** False when media is hidden here: nothing embeds without a click then. */
    autoEmbed?: boolean;
    /** Draws the server's preview card. Return null when there's nothing in it to show. */
    renderPreview: (preview: IPreviewUrlResponse) => ReactNode;
    /** Shown while the server's preview loads. */
    loading?: ReactNode;
    className?: string;
}

/**
 * A link's preview or its embed, with the controls to switch between them.
 */
export function RichEmbed({
    url,
    target,
    ts,
    allowServerPreview = true,
    autoEmbed = true,
    renderPreview,
    loading = null,
    className,
}: RichEmbedProps): JSX.Element | null {
    const client = useMatrixClientContext();
    const preview = useServerPreview(url, ts, allowServerPreview);
    const [always, setAlways] = useAlwaysEmbedSite(target.siteKey);
    // What the user picked here: "embed" plays straight away, "preview" goes back to the card.
    const [choice, setChoice] = useState<"embed" | "preview" | undefined>(undefined);
    // The checkbox starts at the site's current setting, so unticking it and embedding undoes it.
    // null = not touched here, follow the setting.
    const [rememberChoice, setRememberChoice] = useState<boolean | null>(null);
    const rememberSite = rememberChoice ?? always;

    // Haven: set by a YouTube or Twitch player to hand it over to picture-in-picture or a pop-out window.
    const pipHandoffRef = useRef<(() => PipHandoff | null) | null>(null);

    const imageOnlyMxc = previewImageOnly(preview);
    const hasPreview = hasPreviewText(preview) && !imageOnlyMxc;

    // Nothing loads from the link's own site until the user asks (or has said to always embed it),
    // since that site would see the IP address of everyone the message is shown to. Only an image
    // the server has its own copy of shows straight away.
    let mode: "loading" | "preview" | "placeholder" | "embed";
    if (choice === "embed") mode = "embed";
    else if (choice === "preview") mode = hasPreview ? "preview" : "placeholder";
    else if (always && autoEmbed) mode = "embed";
    else if (preview === undefined) mode = "loading";
    else if (hasPreview) mode = "preview";
    else if (autoEmbed && target.kind === "image" && imageOnlyMxc) mode = "embed";
    else mode = "placeholder";

    const onEmbed = (): void => {
        if (rememberSite !== always) setAlways(rememberSite);
        setRememberChoice(null);
        setChoice("embed");
    };

    if (mode === "loading") return <>{loading}</>;
    // A link matched by its path alone whose page turns out to be something else: just its card.
    if (preview && !previewFitsTarget(target, preview)) return <>{renderPreview(preview)}</>;

    if (mode === "embed") {
        // The server's copy of a linked image, so the image's own host never sees the request.
        const imageSrc = imageOnlyMxc ? (client.mxcUrlToHttp(imageOnlyMxc) ?? target.src) : target.src;
        return (
            <div
                className={classNames("mx_RichEmbed", `mx_RichEmbed--${target.kind}`, className, {
                    "mx_RichEmbed--portrait": (target.aspectRatio ?? 1) < 1,
                })}
            >
                <EmbeddedMedia
                    target={target}
                    url={url}
                    imageSrc={imageSrc}
                    preview={preview}
                    autoplay={choice === "embed"}
                    pipHandoffRef={pipHandoffRef}
                />
                {(target.kind === "youtube" ||
                    target.kind === "twitch" ||
                    target.kind === "peertube" ||
                    target.kind === "x") && (
                    <div className="mx_RichEmbed_bar">
                        <a
                            className="mx_RichEmbed_open"
                            href={url}
                            target="_blank"
                            rel="noreferrer noopener"
                            onClick={(e) => e.stopPropagation()}
                        >
                            <PopOutIcon width="16" height="16" aria-hidden />
                            {target.siteLabel}
                        </a>
                        {target.kind !== "x" && (
                            <MediaPipButtons variant="bar" getHandoff={() => pipHandoffRef.current?.() ?? null} />
                        )}
                        {hasPreview && (
                            <button
                                type="button"
                                className="mx_RichEmbed_close"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    // Closing it doesn't move it to picture-in-picture.
                                    withoutAutoPip(() => setChoice("preview"));
                                }}
                            >
                                <CloseIcon width="16" height="16" aria-hidden />
                                {_t("timeline|url_preview|close_embed")}
                            </button>
                        )}
                    </div>
                )}
            </div>
        );
    }

    const previewPipSource = pipSourceFor(target, linkTitle(target, preview));
    const actions = (
        <div className="mx_RichEmbed_actions" onClick={(e) => e.stopPropagation()}>
            <Button kind="secondary" size="md" Icon={PlayIcon} onClick={onEmbed}>
                {_t("timeline|url_preview|embed", { site: target.siteKey })}
            </Button>
            <div className="mx_RichEmbed_side">
                {/* Haven: play it in picture-in-picture or a pop-out window without embedding it here. */}
                {previewPipSource && (
                    <div className="mx_RichEmbed_pipLinks">
                        <MediaPipButtons variant="bar" short getHandoff={() => ({ source: previewPipSource })} />
                    </div>
                )}
                <RememberSiteBox
                    site={target.siteKey}
                    checked={rememberSite}
                    onChange={(checked) => setRememberChoice(checked)}
                />
            </div>
        </div>
    );

    if (mode === "placeholder") {
        return (
            <div
                className={classNames(
                    "mx_RichEmbed",
                    "mx_RichEmbed--placeholder",
                    `mx_RichEmbed_placeholder--${target.kind}`,
                    className,
                )}
            >
                <div className="mx_RichEmbed_placeholder">
                    <span className="mx_RichEmbed_placeholderLabel">{placeholderLabel(target)}</span>
                    {actions}
                </div>
            </div>
        );
    }

    const card = preview && hasPreview ? renderPreview(preview) : null;
    return (
        <div className={classNames("mx_RichEmbed", "mx_RichEmbed--preview", className)}>
            {card}
            {actions}
        </div>
    );
}

/** What the placeholder says it would load. */
function placeholderLabel(target: RichEmbedTarget): string {
    switch (target.kind) {
        case "video":
            return _t("timeline|url_preview|placeholder_video", { site: target.siteKey });
        case "image":
            return _t("timeline|url_preview|placeholder_image", { site: target.siteKey });
        case "x":
            return _t("timeline|url_preview|placeholder_post", { site: target.siteKey });
        default:
            return _t("timeline|url_preview|placeholder_player", { site: target.siteKey });
    }
}

function previewNumber(preview: PreviewState, key: string): number | undefined {
    const value = Number(preview?.[key]);
    return Number.isFinite(value) && value > 0 ? value : undefined;
}

function EmbeddedMedia({
    target,
    url,
    imageSrc,
    preview,
    autoplay,
    pipHandoffRef,
}: {
    target: RichEmbedTarget;
    url: string;
    imageSrc: string;
    preview: PreviewState;
    autoplay: boolean;
    pipHandoffRef: MutableRefObject<(() => PipHandoff | null) | null>;
}): JSX.Element {
    switch (target.kind) {
        case "image":
            return <EmbeddedImage src={imageSrc} url={url} preview={preview} />;
        case "video":
            return <EmbeddedVideo src={target.src} url={url} autoplay={autoplay} />;
        case "x":
            return <XPostEmbed src={target.src} />;
        default:
            return <PlayerEmbed target={target} preview={preview} autoplay={autoplay} pipHandoffRef={pipHandoffRef} />;
    }
}

function EmbeddedImage({ src, url, preview }: { src: string; url: string; preview: PreviewState }): JSX.Element {
    const [failed, setFailed] = useState(false);
    const width = previewNumber(preview, "og:image:width");
    const height = previewNumber(preview, "og:image:height");
    if (failed) return <EmbedFailed url={url} />;
    return (
        <button
            type="button"
            className="mx_RichEmbed_imageButton"
            onClick={(e) => {
                e.stopPropagation();
                Modal.createDialog(
                    ImageView,
                    { src, width, height, name: url, link: url },
                    "mx_Dialog_lightbox",
                    undefined,
                    true,
                );
            }}
        >
            <img
                className="mx_RichEmbed_image"
                src={src}
                alt=""
                loading="lazy"
                decoding="async"
                // Some image hosts refuse requests from other sites (hotlink protection), going
                // by the Referer header: sending none, it loads as it does opened on its own.
                referrerPolicy="no-referrer"
                // Reserve the space before the image loads so the timeline doesn't jump.
                style={width && height ? { aspectRatio: `${width} / ${height}`, width: `${width}px` } : undefined}
                onError={() => setFailed(true)}
            />
        </button>
    );
}

function EmbeddedVideo({ src, url, autoplay }: { src: string; url: string; autoplay: boolean }): JSX.Element {
    const [failed, setFailed] = useState(false);
    const videoRef = useRef<HTMLVideoElement>(null);
    // Haven: moves to picture-in-picture when the user scrolls away or leaves, if they've set it to.
    useAutoPipVideo(
        () => videoRef.current,
        () => handOffVideo(videoRef.current, url),
        url,
    );
    if (failed) return <EmbedFailed url={src} />;
    return (
        <div className="mx_RichEmbed_videoFrame">
            <video
                ref={videoRef}
                className="mx_RichEmbed_video"
                src={src}
                controls
                playsInline
                preload="metadata"
                autoPlay={autoplay}
                onClick={(e) => e.stopPropagation()}
                onError={() => setFailed(true)}
            />
            <MediaPipButtons getHandoff={() => handOffVideo(videoRef.current, url)} />
        </div>
    );
}

function EmbedFailed({ url }: { url: string }): JSX.Element {
    return (
        <div className="mx_RichEmbed_failed">
            {_t("timeline|url_preview|embed_failed")}{" "}
            <a href={url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>
                {_t("timeline|url_preview|open_link")}
            </a>
        </div>
    );
}

/**
 * A YouTube or Twitch player. Unless the user just clicked Embed, it starts as a cover with a play
 * button, so a timeline full of always-embedded links doesn't load a player for each one.
 */
/**
 * Haven: what plays the link in picture-in-picture or a pop-out window: a YouTube or Twitch player,
 * or a video file. Null for what isn't a video.
 */
function pipSourceFor(target: RichEmbedTarget, title: string): PipMediaSource | null {
    if (target.kind === "video") return { kind: "video", src: target.src, title };
    if (target.kind !== "youtube" && target.kind !== "twitch" && target.kind !== "peertube") return null;
    const isYouTube = target.kind === "youtube";
    const src = new URL(target.src);
    if (!isYouTube) src.searchParams.set("autoplay", "true");
    return {
        kind: "iframe",
        src: src.toString(),
        title,
        provider: isYouTube ? "youtube" : "other",
        aspectRatio: target.aspectRatio,
    };
}

/** The link's title, for the player: the page's own, or the site's name. */
function linkTitle(target: RichEmbedTarget, preview: PreviewState): string {
    return typeof preview?.["og:title"] === "string" ? preview["og:title"] : target.siteLabel;
}

/**
 * The always-embed checkbox, on one line beside the Embed button: "Always embed from youtube.com",
 * or "Always embed from site" where the site's name doesn't fit.
 */
function RememberSiteBox({
    site,
    checked,
    onChange,
}: {
    site: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
}): JSX.Element {
    const labelRef = useRef<HTMLLabelElement>(null);
    const [short, setShort] = useState(false);
    /** How wide the label is with the site's name, measured while it shows it. */
    const fullWidth = useRef(0);

    useLayoutEffect(() => {
        const label = labelRef.current;
        // The label sits in a column beside the Embed button, in the row of actions.
        const row = label?.parentElement?.parentElement;
        if (!label || !row) return;
        const measure = (): void => {
            // The text clips rather than overflow, so it's the text's own width that tells.
            const text = label.querySelector<HTMLElement>(".mx_RichEmbed_rememberText");
            if (!short && text) fullWidth.current = label.offsetWidth - text.offsetWidth + text.scrollWidth;
            const others = Array.from(row.children).filter((child) => child !== label.parentElement);
            const used = others.reduce((sum, child) => sum + (child as HTMLElement).offsetWidth, 0);
            const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
            const room = row.clientWidth - used - gap * others.length;
            setShort(fullWidth.current > room);
        };
        measure();
        if (typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(measure);
        observer.observe(row);
        return () => observer.disconnect();
    }, [short, site]);

    return (
        <label className="mx_RichEmbed_remember" ref={labelRef}>
            <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
            <span className="mx_RichEmbed_rememberText">
                {short
                    ? _t("timeline|url_preview|always_embed_this_site")
                    : _t("timeline|url_preview|always_embed_site", { site })}
            </span>
        </label>
    );
}

function PlayerEmbed({
    target,
    preview,
    autoplay,
    pipHandoffRef,
}: {
    target: RichEmbedTarget;
    preview: PreviewState;
    autoplay: boolean;
    pipHandoffRef: MutableRefObject<(() => PipHandoff | null) | null>;
}): JSX.Element {
    const client = useMatrixClientContext();
    const [playing, setPlaying] = useState(autoplay);
    const title = typeof preview?.["og:title"] === "string" ? preview["og:title"] : target.siteLabel;
    const style = { aspectRatio: String(target.aspectRatio ?? 16 / 9) };
    const isYouTube = target.kind === "youtube";

    // Haven: where a YouTube player is, so picture-in-picture carries on from there.
    const tracker = useRef<YouTubeTimeTracker | null>(null);
    const iframeElement = useRef<HTMLIFrameElement | null>(null);
    const iframeRef = useCallback(
        (iframe: HTMLIFrameElement | null) => {
            iframeElement.current = iframe;
            tracker.current?.dispose();
            tracker.current = iframe && isYouTube ? new YouTubeTimeTracker(iframe) : null;
        },
        [isYouTube],
    );
    useEffect(() => () => tracker.current?.dispose(), []);

    // Hands the player over to picture-in-picture, from where it was, and goes back to the cover
    // here so it doesn't play twice.
    useEffect(() => {
        pipHandoffRef.current = (): PipHandoff => {
            const time = playing ? tracker.current?.currentTime : undefined;
            setPlaying(false);
            return { source: pipSourceFor(target, title)!, playback: { time } };
        };
    });

    // Haven: a YouTube player moves to picture-in-picture when the user scrolls away or leaves, if
    // they've set it to. Other players don't say whether they're playing, so they stay.
    useAutoPip(iframeElement, {
        isPlaying: () => playing && !!tracker.current?.playing,
        getHandoff: () => pipHandoffRef.current?.() ?? null,
    });

    if (!playing) {
        const ogImage = typeof preview?.["og:image"] === "string" ? preview["og:image"] : undefined;
        const thumbnail = target.thumbnail ?? (ogImage ? client.mxcUrlToHttp(ogImage, 640, 360, "scale") : null);
        return (
            <button
                type="button"
                className="mx_RichEmbed_cover"
                style={style}
                aria-label={_t("timeline|url_preview|play_embed", { title })}
                onClick={(e) => {
                    e.stopPropagation();
                    setPlaying(true);
                }}
            >
                {thumbnail && <img src={thumbnail} alt="" loading="lazy" decoding="async" />}
                <span className="mx_RichEmbed_coverTitle">{title}</span>
                <span className="mx_RichEmbed_playButton" aria-hidden>
                    <PlayIcon width="32" height="32" />
                </span>
            </button>
        );
    }

    // The player only loads once the user has asked to play it. A YouTube one also reports where it is.
    let src: string;
    if (isYouTube) {
        src = youtubeEmbedSrc(target.src);
    } else {
        const url = new URL(target.src);
        url.searchParams.set("autoplay", "true");
        src = url.toString();
    }
    return (
        <iframe
            ref={iframeRef}
            className="mx_RichEmbed_player"
            style={style}
            src={src}
            title={title}
            sandbox={EMBED_IFRAME_SANDBOX}
            allow={EMBED_IFRAME_ALLOW}
            allowFullScreen
            // The app's page sends no referrer, and YouTube's player refuses to play without one.
            referrerPolicy="strict-origin-when-cross-origin"
        />
    );
}

/** Pull the height out of X's embed resize message. */
export function xEmbedHeight(data: unknown): number | undefined {
    let message = data;
    if (typeof message === "string") {
        try {
            message = JSON.parse(message);
        } catch {
            return undefined;
        }
    }
    const embed = (message as Record<string, unknown> | null)?.["twttr.embed"] as
        | { method?: unknown; params?: unknown }
        | undefined;
    if (embed?.method !== "twttr.private.resize" || !Array.isArray(embed.params)) return undefined;
    const height = Number((embed.params[0] as { height?: unknown } | undefined)?.height);
    return Number.isFinite(height) && height > 0 ? Math.ceil(height) : undefined;
}

/** An X post, sized to its content as X reports it. */
function XPostEmbed({ src }: { src: string }): JSX.Element {
    const ref = useRef<HTMLIFrameElement>(null);
    const [height, setHeight] = useState<number | undefined>(undefined);
    useEffect(() => {
        const onMessage = (e: MessageEvent): void => {
            if (e.origin !== X_ORIGIN || e.source !== ref.current?.contentWindow) return;
            const h = xEmbedHeight(e.data);
            if (h) setHeight(h);
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, []);
    return (
        <iframe
            ref={ref}
            className={classNames("mx_RichEmbed_xPost", { mx_RichEmbed_xPost_sized: height !== undefined })}
            style={height ? { height: `${height}px` } : undefined}
            src={src}
            title="X"
            sandbox={EMBED_IFRAME_SANDBOX}
            allow={EMBED_IFRAME_ALLOW}
            allowFullScreen
            loading="lazy"
        />
    );
}
