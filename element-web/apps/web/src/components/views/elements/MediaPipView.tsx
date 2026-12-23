/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useCallback, useEffect, useRef, useState } from "react";
import classNames from "classnames";
import { createPortal } from "react-dom";
import PopOutIcon from "@vector-im/compound-design-tokens/assets/web/icons/pop-out";
import CloseIcon from "@vector-im/compound-design-tokens/assets/web/icons/close";
import ChatIcon from "@vector-im/compound-design-tokens/assets/web/icons/chat";

import { _t } from "../../../languageHandler";
import { useTypedEventEmitterState } from "../../../hooks/useEventEmitter";
import { MediaPipStore, MediaPipStoreEvent, type PipMediaSource, type PipOrigin } from "../../../stores/MediaPipStore";
import defaultDispatcher from "../../../dispatcher/dispatcher";
import { Action } from "../../../dispatcher/actions";
import { type ViewRoomPayload } from "../../../dispatcher/payloads/ViewRoomPayload";
import { getOrCreateMasterContainer } from "./PersistedElement";
import AccessibleButton from "./AccessibleButton";
import UIStore, { UI_EVENTS } from "../../../stores/UIStore";

/** The room a new player takes until the user resizes one: it's sized to the video's shape inside this box. */
const DEFAULT_BOX: Size = { width: 360, height: 280 };
/** ...and at most this share of the window, on a small one. */
const DEFAULT_WINDOW_SHARE = 0.4;
/** The smallest a video gets, so its controls stay usable: an embedded player's need more room. */
const MIN_VIDEO_WIDTH = 180;
const MIN_EMBED_WIDTH = 240;
const MIN_VIDEO_HEIGHT = 100;
/** The biggest the player gets, and its share of the window at most. */
const MAX_WIDTH = 960;
const MAX_WINDOW_SHARE = 0.8;
/** The audio player: the browser's own audio controls, as wide as the user makes it. */
const AUDIO_HEIGHT = 54;
const DEFAULT_AUDIO_WIDTH = 320;
const MIN_AUDIO_WIDTH = 240;
const MAX_AUDIO_WIDTH = 600;
/** The title bar over audio and embedded players. */
const TITLE_BAR_HEIGHT = 28;
/** Space kept between the player and the window's edges. */
const EDGE_GAP = 16;
/** Space between the player and the header it opens below. */
const HEADER_GAP = 8;
/** Where it opens when there's no room header on screen to open below. */
const FALLBACK_TOP = 72;
/** Headers the player opens below by default: a room's, or a page's in the Social app. */
const HEADER_SELECTORS = [".mx_RoomHeader", ".social_RoomView_backBar"];
/** How far the pointer moves before a press on the video becomes a drag rather than a click. */
const DRAG_THRESHOLD = 5;
/** The bottom of a video, where its own play controls are, which a press there is left to. */
const VIDEO_CONTROLS_HEIGHT = 56;

type Corner = "nw" | "ne" | "sw" | "se";
const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];

interface Position {
    x: number;
    y: number;
}

interface Size {
    width: number;
    height: number;
}

/** Where the user last left the player, so the next one opens there too. */
let lastPosition: Position | null = null;
/** The size the user last gave a video player, and the audio player's width: the next opens at it. */
let lastBox: Size | null = null;
let lastAudioWidth: number | null = null;

function windowSize(): Size {
    return { width: UIStore.instance.windowWidth, height: UIStore.instance.windowHeight };
}

/** The widths a video's player can have, so its controls stay usable and it's never too big. */
function widthLimits(aspectRatio: number, embed: boolean): { min: number; max: number } {
    const win = windowSize();
    const titleBar = embed ? TITLE_BAR_HEIGHT : 0;
    const max = Math.min(
        MAX_WIDTH,
        win.width * MAX_WINDOW_SHARE,
        (win.height * MAX_WINDOW_SHARE - titleBar) * aspectRatio,
    );
    const min = Math.max(embed ? MIN_EMBED_WIDTH : MIN_VIDEO_WIDTH, MIN_VIDEO_HEIGHT * aspectRatio);
    // On a window too small for both, never bigger than it.
    return { min: Math.min(min, max), max };
}

/** The video's size, fitted to `width` within the limits. */
function videoSizeAt(width: number, aspectRatio: number, embed: boolean): Size {
    const limits = widthLimits(aspectRatio, embed);
    const fitted = Math.min(Math.max(width, limits.min), limits.max);
    return { width: Math.round(fitted), height: Math.round(fitted / aspectRatio) };
}

/** The video's size inside `box`, or the box a new player gets. */
export function playerSize(aspectRatio: number, box: Size | null = null, embed = false): Size {
    const win = windowSize();
    const room = box ?? {
        width: Math.min(DEFAULT_BOX.width, win.width * DEFAULT_WINDOW_SHARE),
        height: Math.min(DEFAULT_BOX.height, win.height * DEFAULT_WINDOW_SHARE),
    };
    return videoSizeAt(Math.min(room.width, room.height * aspectRatio), aspectRatio, embed);
}

function audioWidthAt(width: number): number {
    return Math.round(Math.min(Math.max(width, MIN_AUDIO_WIDTH), MAX_AUDIO_WIDTH, windowSize().width));
}

/** The top right of the window, below the room's header. */
function defaultPosition(size: Size): Position {
    let top = FALLBACK_TOP;
    for (const selector of HEADER_SELECTORS) {
        const header = document.querySelector(selector);
        if (header) {
            top = header.getBoundingClientRect().bottom + HEADER_GAP;
            break;
        }
    }
    return { x: windowSize().width - size.width - EDGE_GAP, y: top };
}

/** Keeps the player inside the window. */
function clamp(position: Position, size: Size): Position {
    const win = windowSize();
    return {
        x: Math.min(Math.max(position.x, 0), Math.max(win.width - size.width, 0)),
        y: Math.min(Math.max(position.y, 0), Math.max(win.height - size.height, 0)),
    };
}

/** Opens the room the media came from, at its message, highlighted. */
function goToMessage(origin: PipOrigin): void {
    defaultDispatcher.dispatch<ViewRoomPayload>({
        action: Action.ViewRoom,
        room_id: origin.roomId,
        event_id: origin.eventId,
        highlighted: true,
        scroll_into_view: true,
        metricsTrigger: undefined,
    });
}

/**
 * Haven: the picture-in-picture video and audio player (see MediaPipStore), floating over the app.
 * It opens at the top right below the room header, sized to the video, and can be dragged anywhere
 * in the window and resized from its corners. A video file drags by the video itself, with Pop out
 * and Close over it on hover. Audio and embedded players (YouTube etc., which keep presses inside
 * them to themselves) get a thin title bar to drag them by, which holds Pop out and Close. It's
 * mounted once for the whole logged-in app, so playback carries on while the user moves between
 * rooms and apps.
 */
export function MediaPipView(): JSX.Element | null {
    const store = MediaPipStore.instance;
    const state = useTypedEventEmitterState(store, MediaPipStoreEvent.Update, () =>
        store.poppedOut || !store.source ? null : { source: store.source, aspectRatio: store.aspectRatio },
    );

    // Logging out unmounts this: stop the video with it.
    useEffect(() => () => MediaPipStore.instance.close(), []);

    if (!state) return null;
    // Rendered with the persisted widgets, whose container is painted above the rest of the app.
    return createPortal(
        <FloatingPlayer source={state.source} aspectRatio={state.aspectRatio} />,
        getOrCreateMasterContainer(),
    );
}

interface DragState {
    pointerId: number;
    startX: number;
    startY: number;
    /** The pointer's offset from the player's top left. */
    offsetX: number;
    offsetY: number;
    /** Whether it has moved far enough to be a drag. */
    moved: boolean;
}

interface ResizeState {
    pointerId: number;
    corner: Corner;
    startX: number;
    startY: number;
    start: Position;
    startSize: Size;
}

function FloatingPlayer({ source, aspectRatio }: { source: PipMediaSource; aspectRatio: number }): JSX.Element {
    const store = MediaPipStore.instance;
    // Bumped as the window resizes, so the player is sized and placed for the new window.
    const [, setWindowResizes] = useState(0);
    const isAudio = source.kind === "audio";
    const isEmbed = source.kind === "iframe";
    const hasTitleBar = isAudio || isEmbed;
    const [box, setBox] = useState<Size | null>(lastBox);
    const [audioWidth, setAudioWidth] = useState<number>(lastAudioWidth ?? DEFAULT_AUDIO_WIDTH);
    const mediaSize = isAudio
        ? { width: audioWidthAt(audioWidth), height: AUDIO_HEIGHT }
        : playerSize(aspectRatio, box, isEmbed);
    const size = { width: mediaSize.width, height: mediaSize.height + (hasTitleBar ? TITLE_BAR_HEIGHT : 0) };
    // Null until the user moves it: it then stays at the top right as its size changes.
    const [placed, setPlaced] = useState<Position | null>(lastPosition);
    const position = clamp(placed ?? defaultPosition(size), size);
    const drag = useRef<DragState | null>(null);
    const resize = useRef<ResizeState | null>(null);
    const [dragging, setDragging] = useState(false);
    /** Set after a drag, to stop the click that ends it from playing or pausing the video. */
    const suppressClick = useRef(false);

    const setBodyRef = useCallback((body: HTMLDivElement | null) => store.setHost(body), [store]);

    // Sized and kept inside the window as it's resized.
    useEffect(() => {
        const onResize = (): void => setWindowResizes((n) => n + 1);
        UIStore.instance.on(UI_EVENTS.Resize, onResize);
        return () => {
            UIStore.instance.off(UI_EVENTS.Resize, onResize);
        };
    }, []);

    const onPointerDown = (event: React.PointerEvent<HTMLElement>): void => {
        if (event.button !== 0) return;
        const target = event.target as HTMLElement;
        if (target.closest("button, [role=button], .mx_MediaPip_resize")) return;
        // With a title bar, it drags by that only: the rest is the player's own controls.
        if (hasTitleBar && !target.closest(".mx_MediaPip_titleBar")) return;
        const rect = event.currentTarget.getBoundingClientRect();
        // A video's own controls along its bottom keep their presses.
        if (target.tagName === "VIDEO" && event.clientY > rect.bottom - VIDEO_CONTROLS_HEIGHT) return;
        drag.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            offsetX: event.clientX - position.x,
            offsetY: event.clientY - position.y,
            moved: false,
        };
    };

    const onPointerMove = (event: React.PointerEvent<HTMLElement>): void => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        if (!current.moved) {
            if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < DRAG_THRESHOLD) return;
            current.moved = true;
            // Captured, so the drag keeps up with a pointer that gets ahead of the player.
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
        }
        const next = clamp({ x: event.clientX - current.offsetX, y: event.clientY - current.offsetY }, size);
        lastPosition = next;
        setPlaced(next);
    };

    const onPointerUp = (event: React.PointerEvent<HTMLElement>): void => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        drag.current = null;
        if (!current.moved) return;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
        suppressClick.current = true;
        setDragging(false);
    };

    const onClickCapture = (event: React.MouseEvent): void => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
    };

    const onResizeStart = (corner: Corner, event: React.PointerEvent<HTMLElement>): void => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        resize.current = {
            pointerId: event.pointerId,
            corner,
            startX: event.clientX,
            startY: event.clientY,
            start: position,
            startSize: mediaSize,
        };
        setDragging(true);
    };

    // Resizes from the corner being dragged, keeping the opposite corner where it is, and the
    // video's shape.
    const onResizeMove = (event: React.PointerEvent<HTMLElement>): void => {
        const current = resize.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const dx = (event.clientX - current.startX) * (current.corner.endsWith("e") ? 1 : -1);
        const dy = (event.clientY - current.startY) * (current.corner.startsWith("s") ? 1 : -1);
        let next: Size;
        if (isAudio) {
            const width = audioWidthAt(current.startSize.width + dx);
            lastAudioWidth = width;
            setAudioWidth(width);
            next = { width, height: AUDIO_HEIGHT };
        } else {
            // Whichever way the pointer went further sets the size.
            const grow = Math.abs(dx) > Math.abs(dy * aspectRatio) ? dx : dy * aspectRatio;
            next = videoSizeAt(current.startSize.width + grow, aspectRatio, isEmbed);
            lastBox = next;
            setBox(next);
        }
        const moved = {
            x: current.corner.endsWith("w") ? current.start.x + current.startSize.width - next.width : current.start.x,
            y: current.corner.startsWith("n")
                ? current.start.y + current.startSize.height - next.height
                : current.start.y,
        };
        const nextPosition = clamp(moved, {
            width: next.width,
            height: next.height + (hasTitleBar ? TITLE_BAR_HEIGHT : 0),
        });
        lastPosition = nextPosition;
        setPlaced(nextPosition);
    };

    const onResizeEnd = (event: React.PointerEvent<HTMLElement>): void => {
        const current = resize.current;
        if (!current || current.pointerId !== event.pointerId) return;
        resize.current = null;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
        }
        setDragging(false);
    };

    const origin = source.origin;
    const buttons = (
        <>
            {origin && (
                <AccessibleButton
                    className="mx_MediaPip_button"
                    title={_t("media_pip|go_to_message")}
                    onClick={() => goToMessage(origin)}
                >
                    <ChatIcon width="16" height="16" />
                </AccessibleButton>
            )}
            {MediaPipStore.canPopOut && (
                <AccessibleButton
                    className="mx_MediaPip_button"
                    title={_t("media_pip|pop_out")}
                    onClick={() => void store.popOut()}
                >
                    <PopOutIcon width="16" height="16" />
                </AccessibleButton>
            )}
            <AccessibleButton className="mx_MediaPip_button" title={_t("action|close")} onClick={() => store.close()}>
                <CloseIcon width="16" height="16" />
            </AccessibleButton>
        </>
    );

    return (
        <aside
            className={classNames("mx_MediaPip", {
                "mx_MediaPip--dragging": dragging,
                "mx_MediaPip--titled": hasTitleBar,
                "mx_MediaPip--audio": isAudio,
            })}
            style={{ left: position.x, top: position.y, width: size.width, height: size.height }}
            aria-label={_t("media_pip|label_with_title", { title: source.title })}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onClickCapture={onClickCapture}
        >
            {hasTitleBar ? (
                <>
                    <div className="mx_MediaPip_titleBar">
                        <span className="mx_MediaPip_title" title={source.title}>
                            {source.title}
                        </span>
                        {buttons}
                    </div>
                    <div className="mx_MediaPip_body" ref={setBodyRef} />
                </>
            ) : (
                <>
                    <div className="mx_MediaPip_body" ref={setBodyRef} />
                    {/* Shown on hover. */}
                    <div className="mx_MediaPip_bar">{buttons}</div>
                </>
            )}
            {CORNERS.map((corner) => (
                <div
                    key={corner}
                    className={`mx_MediaPip_resize mx_MediaPip_resize--${corner}`}
                    aria-hidden
                    onPointerDown={(event) => onResizeStart(corner, event)}
                    onPointerMove={onResizeMove}
                    onPointerUp={onResizeEnd}
                    onPointerCancel={onResizeEnd}
                />
            ))}
        </aside>
    );
}
