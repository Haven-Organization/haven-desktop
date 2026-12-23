/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { TypedEventEmitter } from "matrix-js-sdk/src/matrix";
import { logger as rootLogger } from "matrix-js-sdk/src/logger";

import { _t } from "../languageHandler";
import { EMBED_IFRAME_ALLOW, EMBED_IFRAME_SANDBOX } from "../utils/richEmbeds";
import { YouTubeTimeTracker, youtubeEmbedSrc } from "../utils/youtubePlayerTime";
import { POPOUT_PAGE, popoutWindowName } from "../../../../../src/apps/framework/widgetPopout/protocol";

const logger = rootLogger.getChild("MediaPipStore");

/** The message media came from, which the floating player can go back to. */
export interface PipOrigin {
    roomId: string;
    eventId: string;
}

/** The message `event` is, for PipMediaSource.origin, if it has the IDs for it. */
export function pipOriginOf(event: {
    getRoomId(): string | undefined;
    getId(): string | undefined;
}): PipOrigin | undefined {
    const roomId = event.getRoomId();
    const eventId = event.getId();
    return roomId && eventId ? { roomId, eventId } : undefined;
}

/** `source`, with the message it's in when it doesn't say already. */
export function withOrigin(source: PipMediaSource, origin: PipOrigin | undefined): PipMediaSource {
    return source.origin || !origin ? source : { ...source, origin };
}

/** A video or audio file to play in picture-in-picture or a pop-out window. */
export type PipMediaSource = (
    | {
          kind: "video" | "audio";
          /** The file's URL. A blob: URL is copied, as its owner may revoke it. */
          src: string;
          /** The file's data, when it's already in memory (a decrypted file), in place of `src`. */
          blob?: Blob;
          title: string;
      }
    | {
          kind: "iframe";
          /** The embedded player's URL. */
          src: string;
          title: string;
          /** A YouTube player carries on from where it was; other players start over. */
          provider: "youtube" | "other";
          /** Width over height, 16/9 when not given. */
          aspectRatio?: number;
      }
) & {
    /** The message it's in, when it's in one. */
    origin?: PipOrigin;
};

/** Where the media was when it was handed over. */
export interface PipPlayback {
    /** Position in seconds. */
    time?: number;
    /** Whether to play straight away. Defaults to true. */
    playing?: boolean;
    muted?: boolean;
    volume?: number;
    /**
     * The player it's being handed over from, when that one keeps playing until the new one is
     * ready: there's no break in the sound while the new one loads.
     */
    live?: LivePlayer;
}

/** A player handing its media over, which plays on until the new one takes over from it. */
export interface LivePlayer {
    /** Where it is now, in seconds. */
    currentTime: () => number;
    /** Stops it, once the new one is playing (or picture-in-picture closed first). */
    stop: () => void;
}

export enum MediaPipStoreEvent {
    /** Media was opened or closed, moved into a pop-out window, or a video's shape became known. */
    Update = "update",
}

type EventHandlerMap = {
    [MediaPipStoreEvent.Update]: () => void;
};

/** The size a pop-out window opens at; the user can resize it from there. */
const POPOUT_VIDEO_WIDTH = 640;
const POPOUT_AUDIO_SIZE = { width: 420, height: 90 };
const DEFAULT_ASPECT_RATIO = 16 / 9;
/** How long the pop-out page has to load before the attempt counts as failed. */
const POPOUT_LOAD_TIMEOUT_MS = 10000;
const POPOUT_LOAD_POLL_MS = 50;
const POPOUT_CLOSED_POLL_MS = 500;
/** How long a new player has to be ready to play before it takes over anyway. */
const TAKEOVER_TIMEOUT_MS = 8000;

/** The pop-out window's own styles: the player filling it. */
const POPOUT_STYLES = `
html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
body.mx_MediaPip_audioWindow { display: flex; align-items: center; background: #101317; }
.mx_MediaPip_media { display: block; width: 100%; height: 100%; border: 0; object-fit: contain; background: #000; }
audio.mx_MediaPip_media { height: 54px; background: transparent; }
`;

interface ActiveMedia {
    source: PipMediaSource;
    element: HTMLMediaElement | HTMLIFrameElement;
    /** An object URL made for this media, revoked when it closes. */
    ownedUrl?: string;
    youtube?: YouTubeTimeTracker;
    popoutWindow?: Window;
    /** Undoes what watches the pop-out window. */
    popoutCleanup?: () => void;
    /** Where borrowed media goes back to when it closes (see borrow). */
    home?: MediaHome;
    /** The player it came from, still playing until this one takes over (see PipPlayback.live). */
    live?: LivePlayer;
}

/** The spot in a message a borrowed <video> or <audio> came from, and how it looked there. */
interface MediaHome {
    /** Stands in for the media in the message meanwhile. */
    placeholder: HTMLElement;
    /** Puts back what the media had in the message: its look, and React's markers. */
    restore: () => void;
    /** Undoes the stand-ins on the message's element for React (see standInForReact). */
    release: () => void;
}

/**
 * Haven: the video or audio playing in picture-in-picture (a small player floating over the app,
 * see MediaPipView) or in a pop-out window.
 *
 * The player is this store's own <video>, <audio> or <iframe>, made here rather than by React, so
 * it isn't tied to the message it came from: it keeps playing while the user moves between rooms
 * and apps, and can move into a pop-out window and keep playing there. Only one plays this way at a
 * time; opening another closes the first.
 *
 * The pop-out window is Haven's own pop-out page (widget_popout.html), the window widgets and games
 * pop out into, which the desktop app opens as one of its own windows rather than sending to the
 * system browser. It's the same origin as Haven, so the player can simply be moved into it.
 */
export class MediaPipStore extends TypedEventEmitter<MediaPipStoreEvent, EventHandlerMap> {
    private static internalInstance: MediaPipStore | undefined;

    public static get instance(): MediaPipStore {
        if (!MediaPipStore.internalInstance) MediaPipStore.internalInstance = new MediaPipStore();
        return MediaPipStore.internalInstance;
    }

    /** Whether media can pop out into a window of its own. */
    public static get canPopOut(): boolean {
        return typeof window !== "undefined" && typeof window.open === "function";
    }

    private active: ActiveMedia | null = null;
    private host: HTMLElement | null = null;
    /** Counts calls to open, so one overtaken while it waits doesn't install itself. */
    private openRequest = 0;

    /** The media in picture-in-picture or a pop-out window, if any. */
    public get source(): PipMediaSource | null {
        return this.active?.source ?? null;
    }

    /** A video's width over its height: 16/9 until a video file has loaded enough to tell. */
    public get aspectRatio(): number {
        return this.active ? mediaAspectRatio(this.active) : DEFAULT_ASPECT_RATIO;
    }

    /** Whether the media is in a pop-out window rather than floating over the app. */
    public get poppedOut(): boolean {
        return !!this.active?.popoutWindow;
    }

    /**
     * Plays media in picture-in-picture, or in a pop-out window when `popOut` is set. Call it from
     * the click that asked for it: browsers only allow playing with sound and opening a window in
     * response to one.
     */
    public async open(
        source: PipMediaSource,
        playback: PipPlayback = {},
        { popOut = false }: { popOut?: boolean } = {},
    ): Promise<void> {
        const request = ++this.openRequest;
        this.close();

        let ownedUrl: string | undefined;
        let src = source.src;
        if (source.kind !== "iframe" && (source.blob || src.startsWith("blob:"))) {
            try {
                const blob = source.blob ?? (await (await fetch(src)).blob());
                // Overtaken by another: the player it came from stops for that one too.
                if (request !== this.openRequest) return playback.live?.stop();
                ownedUrl = URL.createObjectURL(blob);
                src = ownedUrl;
            } catch (e) {
                logger.warn("Couldn't copy the media for picture-in-picture", e);
                return playback.live?.stop();
            }
        }

        let active: ActiveMedia;
        if (source.kind === "iframe") {
            const iframe = createIframe(source, playback.time);
            active = { source, element: iframe };
            if (source.provider === "youtube") active.youtube = this.trackYouTube(active, iframe);
        } else {
            const live = playback.live;
            // With a player still playing, this one waits until it's ready, then takes over.
            const media = createMedia(
                document,
                source.kind,
                src,
                live ? { ...playback, time: live.currentTime(), playing: false } : playback,
            );
            active = { source, element: media, ownedUrl, live };
            this.watchMedia(active, media);
        }
        this.active = active;

        if (popOut && MediaPipStore.canPopOut) {
            try {
                await this.moveToPopout(active);
                this.emit(MediaPipStoreEvent.Update);
                return;
            } catch (e) {
                // Popups can be refused; float it over the app instead.
                logger.warn("Couldn't open a pop-out window", e);
                if (this.active !== active) return;
            }
        }
        this.attachToHost();
        this.emit(MediaPipStoreEvent.Update);
        if (active.live) void this.takeOverFrom(active, active.element as HTMLMediaElement, active.live);
    }

    /**
     * Plays `media`, a <video> or <audio> that has just left the page while playing (its room was
     * closed, say), in picture-in-picture: the element itself, so it carries on without stopping to
     * load again. Call it in the same task as it left the page, before the browser pauses it.
     */
    public adopt(media: HTMLMediaElement, title: string, origin?: PipOrigin): void {
        this.takeOver(media, title, origin);
    }

    /**
     * Plays `media`, a <video> or <audio> playing in a message that is still on the page (scrolled
     * out of view, say), in picture-in-picture: the element itself, so it carries on without
     * stopping to load again. A placeholder of the same size keeps its spot in the message, and it
     * goes back there, paused, when picture-in-picture closes, unless the message has gone by then.
     */
    public borrow(media: HTMLMediaElement, title: string, origin?: PipOrigin): void {
        const parent = media.parentNode;
        if (!parent) return this.adopt(media, title, origin);
        const placeholder = createPlaceholder(media);
        const saved = {
            className: media.className,
            style: media.getAttribute("style"),
            width: media.getAttribute("width"),
            height: media.getAttribute("height"),
            controls: media.controls,
            playsInline: media instanceof HTMLVideoElement ? media.playsInline : false,
            react: Object.entries(media).filter(([key]) => key.startsWith("__react")),
        };
        // In the same task, so the browser doesn't pause it in between.
        parent.replaceChild(placeholder, media);
        const release = standInForReact(parent, media, placeholder);
        const restore = (): void => {
            media.className = saved.className;
            setOrRemove(media, "style", saved.style);
            setOrRemove(media, "width", saved.width);
            setOrRemove(media, "height", saved.height);
            media.controls = saved.controls;
            if (media instanceof HTMLVideoElement) media.playsInline = saved.playsInline;
            for (const [key, value] of saved.react) (media as unknown as Record<string, unknown>)[key] = value;
        };
        this.takeOver(media, title, origin, { placeholder, restore, release });
    }

    /** Whether `element` is the media in picture-in-picture or a pop-out window now. */
    public holds(element: Element): boolean {
        return this.active?.element === element;
    }

    private takeOver(media: HTMLMediaElement, title: string, origin?: PipOrigin, home?: MediaHome): void {
        ++this.openRequest;
        this.close();
        const kind = media instanceof HTMLVideoElement ? "video" : "audio";
        const active: ActiveMedia = {
            source: { kind, src: media.currentSrc || media.src, title, origin },
            element: media,
            home,
        };
        // Its message's React markers go too: left on, React would take events on it for the
        // message's (gone) and never the floating player's, losing its click and drag handling.
        for (const key of Object.keys(media)) {
            if (key.startsWith("__react")) delete (media as unknown as Record<string, unknown>)[key];
        }
        // Its look in the page goes; it takes the floating player's.
        media.className = "mx_MediaPip_media";
        media.removeAttribute("style");
        media.removeAttribute("width");
        media.removeAttribute("height");
        media.controls = true;
        if (media instanceof HTMLVideoElement) media.playsInline = true;
        this.watchMedia(active, media);
        this.active = active;
        this.attachToHost();
        this.emit(MediaPipStoreEvent.Update);
    }

    /** Moves the floating media into a pop-out window. */
    public async popOut(): Promise<void> {
        const active = this.active;
        if (!active || active.popoutWindow || !MediaPipStore.canPopOut) return;
        try {
            await this.moveToPopout(active);
        } catch (e) {
            logger.warn("Couldn't open a pop-out window", e);
            return;
        }
        this.emit(MediaPipStoreEvent.Update);
    }

    /**
     * Starts `media` from where `live` has got to, once it can play, and stops `live` then: the
     * sound carries on with no break while `media` loads.
     */
    private async takeOverFrom(active: ActiveMedia, media: HTMLMediaElement, live: LivePlayer): Promise<void> {
        try {
            await whenReady(media);
            if (this.active !== active) return;
            await seekTo(media, live.currentTime());
            if (this.active !== active) return;
            await media.play();
        } catch (e) {
            logger.warn("Picture-in-picture media didn't take over smoothly", e);
            if (this.active === active) {
                media.currentTime = live.currentTime();
                media.play().catch((err) => logger.warn("Picture-in-picture media didn't start", err));
            }
        } finally {
            this.stopLive(active);
        }
    }

    /** Stops the player `active` was handed over from, if it's still playing. */
    private stopLive(active: ActiveMedia): void {
        const live = active.live;
        if (!live) return;
        active.live = undefined;
        try {
            live.stop();
        } catch (e) {
            logger.warn("Couldn't stop the player media was handed over from", e);
        }
    }

    /** Stops the media and closes its player and window. */
    public close(): void {
        const active = this.active;
        if (!active) return;
        this.active = null;
        this.stopLive(active);
        active.youtube?.dispose();
        active.popoutCleanup?.();
        const home = active.home;
        if (home) {
            home.release();
            if (home.placeholder.isConnected) {
                // Back to its message, paused where it was.
                const media = active.element as HTMLMediaElement;
                media.pause();
                home.restore();
                home.placeholder.replaceWith(media);
                if (active.popoutWindow && !active.popoutWindow.closed) active.popoutWindow.close();
                this.emit(MediaPipStoreEvent.Update);
                return;
            }
            home.placeholder.remove();
        }
        if (active.source.kind !== "iframe") {
            const media = active.element as HTMLMediaElement;
            media.pause();
            media.removeAttribute("src");
            media.load();
        }
        active.element.remove();
        if (active.ownedUrl) URL.revokeObjectURL(active.ownedUrl);
        if (active.popoutWindow && !active.popoutWindow.closed) active.popoutWindow.close();
        this.emit(MediaPipStoreEvent.Update);
    }

    private watchMedia(active: ActiveMedia, media: HTMLMediaElement): void {
        // A video's shape may only be known later, and the floating player sizes itself to it.
        media.addEventListener("loadedmetadata", () => {
            if (this.active === active && active.element === media) this.emit(MediaPipStoreEvent.Update);
        });
        // Done playing: the player and its window go with it. Not for one it has since moved on
        // from (to a pop-out window), which may be back in its message.
        media.addEventListener("ended", () => {
            if (this.active === active && active.element === media) this.close();
        });
    }

    /** Follows a YouTube player's position, and closes it when the video ends. */
    private trackYouTube(active: ActiveMedia, iframe: HTMLIFrameElement): YouTubeTimeTracker {
        return new YouTubeTimeTracker(iframe, () => {
            if (this.active === active) this.close();
        });
    }

    /** Where the floating player shows its media: MediaPipView's body, or null when it unmounts. */
    public setHost(host: HTMLElement | null): void {
        this.host = host;
        this.attachToHost();
    }

    private attachToHost(): void {
        const active = this.active;
        if (!active || active.popoutWindow) return;
        // Until the floating player renders, adopted media waits in the page out of sight: out of
        // it, the browser would pause it.
        const host = this.host ?? (active.element.isConnected ? null : holdingPlace());
        if (!host || active.element.parentElement === host) return;
        host.append(active.element);
    }

    private async moveToPopout(active: ActiveMedia): Promise<void> {
        const size =
            active.source.kind === "audio"
                ? POPOUT_AUDIO_SIZE
                : {
                      width: POPOUT_VIDEO_WIDTH,
                      height: Math.round(POPOUT_VIDEO_WIDTH / mediaAspectRatio(active)),
                  };
        const url = new URL(POPOUT_PAGE, window.location.href).toString();
        const popup = window.open(
            url,
            popoutWindowName("media"),
            `popup=yes,width=${size.width},height=${size.height}`,
        );
        if (!popup) throw new Error("The window was refused");

        const doc = await waitForPopoutDocument(popup);
        if (this.active !== active) {
            popup.close();
            return;
        }

        doc.title = active.source.title;
        const style = doc.createElement("style");
        style.textContent = POPOUT_STYLES;
        doc.head.append(style);
        if (active.source.kind === "audio") doc.body.classList.add("mx_MediaPip_audioWindow");

        if (active.source.kind === "iframe") {
            // An iframe would reload anyway, so start a new player from where this one was.
            const time = active.youtube?.currentTime;
            active.youtube?.dispose();
            active.element.remove();
            active.element = createIframe(active.source, time);
            if (active.source.provider === "youtube") active.youtube = this.trackYouTube(active, active.element);
        }
        if (active.source.kind === "iframe") {
            doc.body.append(active.element);
        } else {
            this.moveMediaToPopout(active, doc);
        }
        active.popoutWindow = popup;

        const onClosed = (): void => {
            if (this.active === active) this.close();
        };
        const closedPoll = window.setInterval(() => {
            if (popup.closed) onClosed();
        }, POPOUT_CLOSED_POLL_MS);
        popup.addEventListener("pagehide", onClosed);
        active.popoutCleanup = () => {
            window.clearInterval(closedPoll);
            popup.removeEventListener("pagehide", onClosed);
        };
    }

    /**
     * Moves the <video> or <audio> into the pop-out window `doc`. The browser loads it again there,
     * from the start, so it's put back where it was, and plays on if it was playing.
     */
    private moveMediaToPopout(active: ActiveMedia, doc: Document): void {
        const media = active.element as HTMLMediaElement;
        // Handed over from a player that's still going (see PipPlayback.live): it stops now.
        const time = active.live?.currentTime() ?? media.currentTime;
        const playing = !!active.live || !media.paused;
        this.stopLive(active);
        doc.body.append(media);
        void (async (): Promise<void> => {
            try {
                // The reload starts after the move: once it has, wait for it to know the file.
                await new Promise((resolve) => window.setTimeout(resolve, 0));
                if (media.readyState < 1) await waitFor(media, "loadedmetadata");
                if (this.active !== active) return;
                await seekTo(media, time);
            } catch (e) {
                logger.warn("Pop-out media didn't go back to where it was", e);
            }
            if (playing && this.active === active) {
                media.play().catch((e) => logger.warn("Pop-out media didn't start", e));
            }
        })();
    }
}

/** Resolves once `media` has enough to start playing. */
function whenReady(media: HTMLMediaElement): Promise<void> {
    // HAVE_FUTURE_DATA
    if (media.readyState >= 3) return Promise.resolve();
    return waitFor(media, "canplay");
}

/** Moves `media` to `time`, resolving once it has got there. */
function seekTo(media: HTMLMediaElement, time: number): Promise<void> {
    if (!Number.isFinite(time) || Math.abs(media.currentTime - time) < 0.05) return Promise.resolve();
    const seeked = waitFor(media, "seeked");
    media.currentTime = time;
    return seeked;
}

/** Resolves on `media`'s `event`, or rejects on an error or after TAKEOVER_TIMEOUT_MS. */
function waitFor(media: HTMLMediaElement, event: "canplay" | "seeked" | "loadedmetadata"): Promise<void> {
    return new Promise((resolve, reject) => {
        const done = (fn: () => void): void => {
            media.removeEventListener(event, onEvent);
            media.removeEventListener("error", onError);
            window.clearTimeout(timer);
            fn();
        };
        const onEvent = (): void => done(resolve);
        const onError = (): void => done(() => reject(new Error(`The media failed to load (${event})`)));
        const timer = window.setTimeout(
            () => done(() => reject(new Error(`No ${event} in time`))),
            TAKEOVER_TIMEOUT_MS,
        );
        media.addEventListener(event, onEvent);
        media.addEventListener("error", onError);
    });
}

/** Waits for the pop-out page to load in `popup`, closing it if it never does. */
function waitForPopoutDocument(popup: Window): Promise<Document> {
    const started = Date.now();
    return new Promise((resolve, reject) => {
        const poll = (): void => {
            if (popup.closed) return reject(new Error("The window closed before it loaded"));
            try {
                // Throws while the window is on another origin, e.g. when the desktop app sent it
                // somewhere this window can't reach.
                if (popup.location.pathname.endsWith(POPOUT_PAGE) && popup.document.readyState === "complete") {
                    return resolve(popup.document);
                }
            } catch {
                // Not reachable yet.
            }
            if (Date.now() - started > POPOUT_LOAD_TIMEOUT_MS) {
                popup.close();
                return reject(new Error("The window's page never loaded"));
            }
            window.setTimeout(poll, POPOUT_LOAD_POLL_MS);
        };
        poll();
    });
}

/** What stands in a message for media borrowed from it (see MediaPipStore.borrow): the same size. */
function createPlaceholder(media: HTMLMediaElement): HTMLElement {
    const placeholder = document.createElement("div");
    placeholder.className = "mx_MediaPip_placeholder";
    placeholder.textContent = _t("media_pip|playing_in_pip");
    const rect = media.getBoundingClientRect();
    const style = getComputedStyle(media);
    // Laid out as the media was, so the timeline doesn't move.
    placeholder.style.display = style.display === "inline" ? "inline-block" : style.display;
    placeholder.style.verticalAlign = style.verticalAlign;
    placeholder.style.width = `${rect.width}px`;
    placeholder.style.height = `${rect.height}px`;
    placeholder.style.lineHeight = `${rect.height}px`;
    placeholder.style.borderRadius = style.borderRadius;
    return placeholder;
}

/**
 * While media is borrowed from a message, React still has it as a child of `parent`: has the
 * placeholder stand in for it there, so React can take it out of the message, or put things next to
 * it, as usual. Returns what undoes this.
 */
function standInForReact(parent: Node, media: Node, placeholder: Node): () => void {
    const own = parent as Node & Record<"removeChild" | "insertBefore", unknown>;
    own.removeChild = function <T extends Node>(this: Node, child: T): T {
        if (child !== media) return Node.prototype.removeChild.call(this, child) as T;
        if (placeholder.parentNode === this) Node.prototype.removeChild.call(this, placeholder);
        return child;
    };
    own.insertBefore = function <T extends Node>(this: Node, node: T, child: Node | null): T {
        return Node.prototype.insertBefore.call(this, node, child === media ? placeholder : child) as T;
    };
    return () => {
        // Back to Node's own.
        Reflect.deleteProperty(parent, "removeChild");
        Reflect.deleteProperty(parent, "insertBefore");
    };
}

function setOrRemove(element: Element, name: string, value: string | null): void {
    if (value === null) element.removeAttribute(name);
    else element.setAttribute(name, value);
}

/** Where adopted media waits for the floating player (see attachToHost). */
function holdingPlace(): HTMLElement {
    let holder = document.getElementById("mx_MediaPip_holding");
    if (!holder) {
        holder = document.createElement("div");
        holder.id = "mx_MediaPip_holding";
        holder.setAttribute("aria-hidden", "true");
        holder.style.cssText =
            "position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
        document.body.append(holder);
    }
    return holder;
}

function mediaAspectRatio(active: ActiveMedia): number {
    if (active.source.kind === "iframe") return active.source.aspectRatio ?? DEFAULT_ASPECT_RATIO;
    const media = active.element as HTMLVideoElement;
    return media.videoWidth && media.videoHeight ? media.videoWidth / media.videoHeight : DEFAULT_ASPECT_RATIO;
}

function createMedia(doc: Document, kind: "video" | "audio", src: string, playback: PipPlayback): HTMLMediaElement {
    const media = doc.createElement(kind);
    media.className = "mx_MediaPip_media";
    media.controls = true;
    if (media instanceof HTMLVideoElement) media.playsInline = true;
    media.preload = "auto";
    if (playback.muted) media.muted = true;
    if (playback.volume !== undefined) media.volume = playback.volume;
    media.src = src;
    if (playback.time) media.currentTime = playback.time;
    if (playback.playing !== false) {
        media.play().catch((e) => logger.warn("Picture-in-picture media didn't start", e));
    }
    return media;
}

function createIframe(source: Extract<PipMediaSource, { kind: "iframe" }>, time?: number): HTMLIFrameElement {
    const iframe = document.createElement("iframe");
    iframe.className = "mx_MediaPip_media";
    iframe.title = source.title;
    iframe.setAttribute("sandbox", EMBED_IFRAME_SANDBOX);
    iframe.allow = EMBED_IFRAME_ALLOW;
    iframe.allowFullscreen = true;
    // YouTube's player refuses to play without a referrer.
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.src = source.provider === "youtube" ? youtubeEmbedSrc(source.src, time) : source.src;
    return iframe;
}
