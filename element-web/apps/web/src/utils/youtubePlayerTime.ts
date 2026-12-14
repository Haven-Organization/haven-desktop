/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

/*
 * Haven: where an embedded YouTube player is in its video, so picture-in-picture and pop out can
 * carry on from the same spot in a new player.
 *
 * A player loaded with enablejsapi=1 reports its state to the page once the page says it's
 * listening, through postMessage, with no need for YouTube's own script.
 */

/** How often to tell the player we're listening, until it starts reporting. */
const LISTEN_INTERVAL_MS = 1000;

/**
 * A YouTube embed's URL with its JavaScript API turned on, set to start playing straight away,
 * from `startSeconds` when given.
 */
export function youtubeEmbedSrc(src: string, startSeconds?: number): string {
    const url = new URL(src);
    url.searchParams.set("enablejsapi", "1");
    url.searchParams.set("autoplay", "1");
    if (startSeconds !== undefined && startSeconds >= 1) {
        url.searchParams.set("start", String(Math.floor(startSeconds)));
    }
    return url.toString();
}

/** The YouTube player's state while it's playing (its API's PlayerState.PLAYING). */
const YOUTUBE_PLAYING = 1;
const YOUTUBE_ENDED = 0;

/** Follows the playback position of a YouTube player in an iframe loaded with youtubeEmbedSrc. */
export class YouTubeTimeTracker {
    private time: number | undefined;
    private playerState: number | undefined;
    private listenTimer: number | undefined;
    private listeningWindow: Window | null = null;

    /** `onEnded` is called when the video plays to its end. */
    public constructor(
        private readonly iframe: HTMLIFrameElement,
        private readonly onEnded?: () => void,
    ) {
        iframe.addEventListener("load", this.onLoad);
    }

    /** The player's position in seconds, once it has reported one. */
    public get currentTime(): number | undefined {
        return this.time;
    }

    /** Whether the player is playing, as far as it has said. */
    public get playing(): boolean {
        return this.playerState === YOUTUBE_PLAYING;
    }

    public dispose(): void {
        this.iframe.removeEventListener("load", this.onLoad);
        this.stopListening();
    }

    private onLoad = (): void => {
        this.stopListening();
        // Messages from the player arrive at the window the iframe is in, which is a different one
        // when it has moved into a pop-out window.
        this.listeningWindow = this.iframe.ownerDocument.defaultView;
        this.listeningWindow?.addEventListener("message", this.onMessage);
        const ping = (): void => {
            this.iframe.contentWindow?.postMessage(
                JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
                "*",
            );
        };
        ping();
        this.listenTimer = window.setInterval(ping, LISTEN_INTERVAL_MS);
    };

    private onMessage = (event: MessageEvent): void => {
        if (event.source !== this.iframe.contentWindow || typeof event.data !== "string") return;
        let data: unknown;
        try {
            data = JSON.parse(event.data);
        } catch {
            return;
        }
        const info = (data as { info?: { currentTime?: unknown; playerState?: unknown } } | null)?.info;
        if (typeof info?.playerState === "number") {
            const ended = info.playerState === YOUTUBE_ENDED && this.playerState !== YOUTUBE_ENDED;
            this.playerState = info.playerState;
            if (ended) this.onEnded?.();
        }
        if (typeof info?.currentTime !== "number") return;
        this.time = info.currentTime;
        // It reports on its own from here on.
        if (this.listenTimer !== undefined) {
            window.clearInterval(this.listenTimer);
            this.listenTimer = undefined;
        }
    };

    private stopListening(): void {
        if (this.listenTimer !== undefined) window.clearInterval(this.listenTimer);
        this.listenTimer = undefined;
        this.listeningWindow?.removeEventListener("message", this.onMessage);
        this.listeningWindow = null;
    }
}
