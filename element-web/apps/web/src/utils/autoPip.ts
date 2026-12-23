/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { type RefObject, useContext, useLayoutEffect, useRef } from "react";
import { logger } from "matrix-js-sdk/src/logger";

import SettingsStore from "../settings/SettingsStore";
import { MediaPipStore, type PipOrigin, withOrigin } from "../stores/MediaPipStore";
import { type PipHandoff } from "../components/views/elements/MediaPipButtons";
import { PipOriginContext } from "../contexts/PipOriginContext";

/** Set while a player is being closed on purpose, so it doesn't move to picture-in-picture. */
let skipping = false;

/**
 * Runs `action`, which closes a player on purpose (an embed's Close button, say), without the
 * player moving to picture-in-picture as it goes.
 */
export function withoutAutoPip(action: () => void): void {
    skipping = true;
    try {
        action();
    } finally {
        // React removes the player after the click handler that closed it, in the same task.
        setTimeout(() => {
            skipping = false;
        }, 0);
    }
}

/** What watchAutoPip needs to know about a player. */
export interface AutoPipPlayer {
    /** Whether the user has it playing now. */
    isPlaying: () => boolean;
    /** Hands it over (see MediaPipButtons), pausing the inline copy. */
    getHandoff: () => PipHandoff | null | Promise<PipHandoff | null>;
    /**
     * When the player goes away: moves the element itself to picture-in-picture, still playing,
     * once it has left the page (see MediaPipStore.adopt). False if it hasn't, to hand it over the
     * usual way.
     */
    adopt?: () => boolean;
    /**
     * When it's scrolled out of view: moves the element itself to picture-in-picture, still
     * playing, leaving a placeholder in its spot (see MediaPipStore.borrow). False if it can't, to
     * hand it over the usual way.
     */
    borrow?: () => boolean;
}

/**
 * Haven: with the "Haven.autoPipMedia" setting on, hands media the user is playing to the floating
 * player (MediaPipStore) when it's scrolled out of view, or when it goes away because the user moved
 * to another room, page or app.
 *
 * Watches `element`, the player on screen. Returns what to call when the player goes away, which
 * also hands it over if it's still playing then: call it while the player is still playing, i.e.
 * before the browser pauses a removed element, as from a layout effect's cleanup.
 */
export function watchAutoPip(element: Element, player: AutoPipPlayer): () => void {
    let stopped = false;
    const shouldHandOff = (): boolean =>
        !stopped &&
        !skipping &&
        // Already there: borrowed when it was scrolled away.
        !MediaPipStore.instance.holds(element) &&
        !!SettingsStore.getValue("Haven.autoPipMedia") &&
        player.isPlaying();
    const handOff = (): void => {
        if (!shouldHandOff()) return;
        void Promise.resolve(player.getHandoff())
            .then((handoff) => {
                if (handoff) return MediaPipStore.instance.open(handoff.source, handoff.playback);
            })
            .catch((e) => logger.warn("Couldn't move media to picture-in-picture", e));
    };

    const observer =
        typeof IntersectionObserver === "undefined"
            ? null
            : new IntersectionObserver((entries) => {
                  if (!entries.some((entry) => !entry.isIntersecting)) return;
                  if (player.borrow && shouldHandOff() && player.borrow()) return;
                  handOff();
              });
    observer?.observe(element);

    return () => {
        observer?.disconnect();
        const adopt = player.adopt;
        if (adopt && shouldHandOff()) {
            // React takes the player out of the page later in this same commit; the element moves
            // then, still in this task, before the browser would pause it for leaving the page.
            queueMicrotask(() => {
                if (adopt()) return;
                stopped = false;
                handOff();
                stopped = true;
            });
        } else {
            handOff();
        }
        stopped = true;
    };
}

/**
 * Tracks whether the user started a <video> or <audio> playing. One that started on its own (a
 * video set to autoplay) doesn't count, so scrolling past it doesn't open a player, and nor does
 * one that loops.
 */
export function watchUserPlaying(media: HTMLMediaElement): { isPlaying: () => boolean; stop: () => void } {
    let playing = false;
    const onPlay = (): void => {
        // Started from a click or key press, or from the media's own controls.
        playing = navigator.userActivation?.isActive ?? true;
    };
    const onPause = (): void => {
        playing = false;
    };
    media.addEventListener("play", onPlay);
    media.addEventListener("pause", onPause);
    media.addEventListener("ended", onPause);
    return {
        // A looping one is shown as a GIF (see VideoBodyViewModel), which stays where it is.
        isPlaying: () => playing && !media.ended && !media.loop,
        stop: () => {
            media.removeEventListener("play", onPlay);
            media.removeEventListener("pause", onPause);
            media.removeEventListener("ended", onPause);
        },
    };
}

/**
 * Keeps `start` running on the element `getElement` gives after each render, starting it again when
 * that changes (an element that only appears once some content is shown, say) and stopping it
 * when the component unmounts. Layout effects, so the watch hands over before the browser pauses a
 * removed element.
 */
function useWatchElement<E extends Element>(
    getElement: () => E | null | undefined,
    start: (element: E) => () => void,
): void {
    const watching = useRef<{ element: E; stop: () => void } | null>(null);
    useLayoutEffect(() => {
        const element = getElement() ?? null;
        if (watching.current?.element === element) return;
        watching.current?.stop();
        watching.current = element ? { element, stop: start(element) } : null;
    });
    useLayoutEffect(
        () => () => {
            watching.current?.stop();
            watching.current = null;
        },
        [],
    );
}

/**
 * watchAutoPip for a <video> on screen, found by `getVideo` once it's mounted, handed over with
 * `getHandoff`. Only a video the user started counts (see watchUserPlaying).
 */
export function useAutoPipVideo(
    getVideo: () => HTMLVideoElement | null | undefined,
    getHandoff: () => PipHandoff | null | Promise<PipHandoff | null>,
    title: string,
): void {
    const origin = useContext(PipOriginContext);
    const latest = useRef({ getHandoff, title, origin });
    useLayoutEffect(() => {
        latest.current = { getHandoff, title, origin };
    });
    useWatchElement(getVideo, (video) => {
        const playing = watchUserPlaying(video);
        const stop = watchAutoPip(video, {
            isPlaying: playing.isPlaying,
            getHandoff: () => handoffWithOrigin(latest.current.getHandoff(), latest.current.origin),
            // Leaving the room: the playing video itself moves, without stopping.
            adopt: () => {
                if (video.isConnected) return false;
                MediaPipStore.instance.adopt(video, latest.current.title, latest.current.origin);
                return true;
            },
            // Scrolling away: likewise, with a placeholder keeping its spot in the message.
            borrow: () => {
                if (!video.isConnected) return false;
                MediaPipStore.instance.borrow(video, latest.current.title, latest.current.origin);
                return true;
            },
        });
        return () => {
            stop();
            playing.stop();
        };
    });
}

/** watchAutoPip for the element in `ref`. */
export function useAutoPip(ref: RefObject<Element | null>, player: AutoPipPlayer): void {
    const origin = useContext(PipOriginContext);
    const latest = useRef({ player, origin });
    useLayoutEffect(() => {
        latest.current = { player, origin };
    });
    useWatchElement(
        () => ref.current,
        (element) =>
            watchAutoPip(element, {
                isPlaying: () => latest.current.player.isPlaying(),
                getHandoff: () => handoffWithOrigin(latest.current.player.getHandoff(), latest.current.origin),
            }),
    );
}

/** A handoff's media, with the message it's in when it doesn't say already. */
async function handoffWithOrigin(
    handoff: PipHandoff | null | Promise<PipHandoff | null>,
    origin: PipOrigin | undefined,
): Promise<PipHandoff | null> {
    const resolved = await handoff;
    return resolved && { ...resolved, source: withOrigin(resolved.source, origin) };
}
