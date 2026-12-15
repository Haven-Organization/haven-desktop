/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

/*
 * Haven: the thumbnail picker for a Flash game being sent (UploadConfirmDialog). A Flash movie has
 * no icon of its own, so its message carries a thumbnail (info.thumbnail_url, as an image's does),
 * which the game's cartridge and its icon in the user's apps show.
 *
 * The game plays here, muted, in the game sandbox, and a frame of it is taken as the thumbnail once
 * it has drawn something. The user can take another as it plays ("Use this frame"), pick an image
 * of their own (cover art, say), or send it without one. The thumbnail is a square window onto the
 * picture, which they drag and zoom to choose the part sent (thumbnailFraming.ts); zoomed all the
 * way out, that's the whole picture.
 */

import React, { type JSX, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { logger } from "matrix-js-sdk/src/logger";
import ArrowLeftIcon from "@vector-im/compound-design-tokens/assets/web/icons/arrow-left";
import ZoomInIcon from "@vector-im/compound-design-tokens/assets/web/icons/zoom-in";
import ZoomOutIcon from "@vector-im/compound-design-tokens/assets/web/icons/zoom-out";
import classNames from "classnames";

import { _t } from "../../../languageHandler";
import AccessibleButton from "../elements/AccessibleButton";
import { readFlashArchive } from "../../../utils/flash";
import { newWebxdcToken, type WebxdcArchive, webxdcSandbox } from "../../../utils/webxdc";
import { WEBXDC_IFRAME_ALLOW, webxdcFrameSandbox } from "../../../utils/WebxdcPopoutStore";
import {
    clampView,
    cropRect,
    initialView,
    MAX_ZOOM,
    minZoom,
    type PictureSize,
    type ThumbnailView,
    windowSide,
    ZOOM_STEP,
    zoomView,
} from "./thumbnailFraming";

/** The longest side of a thumbnail. */
const THUMBNAIL_SIZE = 512;
/** When the first frame is tried, and how often again until the game has drawn something. */
const FIRST_CAPTURE_MS = 3000;
const CAPTURE_RETRY_MS = 1000;
/** Past this, the game is left to the user: it may be waiting for a click. */
const CAPTURE_GIVE_UP_MS = 20_000;
/** How long the game's page has to answer for a frame. */
const FRAME_ANSWER_MS = 3000;
/** How long the window rests before its part of the picture is cut out again. */
const CROP_DELAY_MS = 150;

/**
 * The part of `image` in the window, redrawn at most THUMBNAIL_SIZE across: a frame as a JPEG, a
 * chosen image as a PNG, so art with a transparent background keeps it.
 */
async function cropThumbnail(
    image: Blob,
    rect: ReturnType<typeof cropRect>,
    type: "image/jpeg" | "image/png",
): Promise<Blob> {
    const bitmap = await createImageBitmap(image);
    try {
        const scale = Math.min(1, THUMBNAIL_SIZE / Math.max(rect.width, rect.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(rect.width * scale));
        canvas.height = Math.max(1, Math.round(rect.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("no canvas");
        context.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
        return await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no image"))), type, 0.85),
        );
    } finally {
        bitmap.close();
    }
}

interface Props {
    file: File;
    /** The thumbnail to send with it, or null for none. */
    onChange: (thumbnail: Blob | null) => void;
}

/** The picture the thumbnail is cut from, and where the window onto it is. */
interface Picture extends PictureSize {
    image: Blob;
    url: string;
    type: "image/jpeg" | "image/png";
    view: ThumbnailView;
}

async function readPicture(image: Blob, type: Picture["type"]): Promise<Picture> {
    const bitmap = await createImageBitmap(image);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return { image, url: URL.createObjectURL(image), type, ...size, view: initialView(size) };
}

export default function FlashThumbnailPicker({ file, onChange }: Props): JSX.Element {
    const frameRef = useRef<HTMLIFrameElement>(null);
    // A sandbox of its own, as a game played from a message has.
    const [sandbox] = useState(() => webxdcSandbox(newWebxdcToken()));
    const [archive, setArchive] = useState<WebxdcArchive>();
    const [failed, setFailed] = useState(false);
    const [picture, setPicture] = useState<Picture | null>(null);
    const [capturing, setCapturing] = useState(true);
    // Set by the frame's session below: asks the game for what's on screen.
    const captureRef = useRef<() => Promise<Blob | null>>(undefined);
    // The user's own choice, after which frames aren't taken on their own any more.
    const chosen = useRef(false);

    const name = file.name.replace(/\.swf$/i, "");
    useEffect(() => {
        let canceled = false;
        readFlashArchive(file, name, { capture: true }).then(
            (read) => !canceled && setArchive(read),
            (e) => {
                logger.warn("Couldn't open the Flash game to take its thumbnail", e);
                if (!canceled) setFailed(true);
            },
        );
        return () => {
            canceled = true;
        };
    }, [file, name]);

    const choose = useCallback((next: Picture | null): void => {
        setPicture((current) => {
            if (current && current.url !== next?.url) URL.revokeObjectURL(current.url);
            return next;
        });
    }, []);
    // The last one goes with the dialog.
    const latest = useRef(picture);
    latest.current = picture;
    useEffect(
        () => () => {
            if (latest.current) URL.revokeObjectURL(latest.current.url);
        },
        [],
    );

    // The part in the window is cut out once it stops moving, and handed on as the thumbnail.
    useEffect(() => {
        if (!picture) {
            onChange(null);
            return;
        }
        let canceled = false;
        const timer = setTimeout(() => {
            cropThumbnail(picture.image, cropRect(picture, picture.view), picture.type).then(
                (blob) => !canceled && onChange(blob),
                (e) => logger.warn("Couldn't make the thumbnail", e),
            );
        }, CROP_DELAY_MS);
        return () => {
            canceled = true;
            clearTimeout(timer);
        };
    }, [picture, onChange]);

    const useFrame = useCallback(
        async (frame: Blob): Promise<void> => choose(await readPicture(frame, "image/jpeg")),
        [choose],
    );

    // The game, in the sandbox as when it's played, talking to this rather than a game session:
    // it only needs its files, and to hand over frames.
    useLayoutEffect(() => {
        const frame = frameRef.current;
        if (!frame || !archive) return;
        const token = newWebxdcToken();
        const targetOrigin = sandbox.bundled ? "*" : sandbox.origin;
        const post = (message: Record<string, unknown>): void =>
            frame.contentWindow?.postMessage({ ...message, token }, targetOrigin);
        const waiting = new Map<number, (image: Blob | null) => void>();
        let nextId = 1;
        let sentFiles = false;

        const onMessage = (event: MessageEvent): void => {
            if (event.source !== frame.contentWindow) return;
            const data = event.data as Record<string, unknown> | null;
            if (!data || data.token !== token) return;
            if (data.type === "xdc.ready" && !sentFiles) {
                sentFiles = true;
                post({
                    type: "xdc.files",
                    files: archive.files,
                    // No save, and no player: nothing it does here is kept.
                    meta: { selfAddr: "", selfName: "", maxSize: 0, realtimeMaxSize: 0, saveKey: "", save: null },
                });
            } else if (data.type === "xdc.frame") {
                waiting.get(Number(data.id))?.(data.image instanceof Blob ? data.image : null);
            } else if (data.type === "xdc.error") {
                setFailed(true);
            }
        };
        window.addEventListener("message", onMessage);
        frame.src = `${sandbox.page}#t=${token}&o=${encodeURIComponent(window.location.origin)}`;

        captureRef.current = () =>
            new Promise<Blob | null>((resolve) => {
                const id = nextId++;
                const timer = setTimeout(() => done(null), FRAME_ANSWER_MS);
                function done(image: Blob | null): void {
                    clearTimeout(timer);
                    waiting.delete(id);
                    resolve(image);
                }
                waiting.set(id, done);
                post({ type: "xdc.captureFrame", id });
            });

        // The first frame the game draws, taken on its own.
        const started = Date.now();
        let timer = setTimeout(async function tryCapture(): Promise<void> {
            if (chosen.current) return;
            const image = await captureRef.current?.();
            if (chosen.current) return;
            if (image) {
                setCapturing(false);
                await useFrame(image).catch((e) => logger.warn("Couldn't make a thumbnail of the frame", e));
            } else if (Date.now() - started < CAPTURE_GIVE_UP_MS) {
                timer = setTimeout(tryCapture, CAPTURE_RETRY_MS);
            } else {
                setCapturing(false);
            }
        }, FIRST_CAPTURE_MS);

        return () => {
            clearTimeout(timer);
            window.removeEventListener("message", onMessage);
            for (const done of waiting.values()) done(null);
            captureRef.current = undefined;
        };
    }, [archive, sandbox, useFrame]);

    const onUseThisFrame = useCallback(async (): Promise<void> => {
        const image = await captureRef.current?.();
        if (!image) return;
        chosen.current = true;
        setCapturing(false);
        await useFrame(image).catch((e) => logger.warn("Couldn't make a thumbnail of the frame", e));
    }, [useFrame]);

    const fileInput = useRef<HTMLInputElement>(null);
    const onImageChosen = useCallback(
        async (ev: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
            const image = ev.target.files?.[0];
            ev.target.value = "";
            if (!image) return;
            chosen.current = true;
            setCapturing(false);
            try {
                choose(await readPicture(image, "image/png"));
            } catch (e) {
                logger.warn("Couldn't use that image as the thumbnail", e);
            }
        },
        [choose],
    );

    const onNone = useCallback((): void => {
        chosen.current = true;
        setCapturing(false);
        choose(null);
    }, [choose]);

    const setView = useCallback(
        (change: (picture: Picture) => ThumbnailView): void =>
            setPicture((current) => current && { ...current, view: clampView(current, change(current)) }),
        [],
    );
    const onZoom = (factor: number): void => setView((p) => zoomView(p, p.view, factor));

    let status: string;
    if (picture) status = "";
    else if (failed) status = _t("upload_file|flash_thumbnail_failed");
    else if (capturing) status = _t("upload_file|flash_thumbnail_capturing");
    else status = _t("upload_file|flash_thumbnail_none");

    return (
        <div className="mx_FlashThumbnailPicker">
            <div className="mx_FlashThumbnailPicker_heading">{_t("upload_file|flash_thumbnail_heading")}</div>
            <div className="mx_FlashThumbnailPicker_body">
                <div className="mx_FlashThumbnailPicker_game">
                    {archive && !failed && (
                        <iframe
                            ref={frameRef}
                            title={name}
                            sandbox={webxdcFrameSandbox(sandbox)}
                            allow={WEBXDC_IFRAME_ALLOW}
                            referrerPolicy="no-referrer"
                        />
                    )}
                </div>
                <div className="mx_FlashThumbnailPicker_side">
                    {picture ? (
                        <ThumbnailWindow picture={picture} setView={setView} />
                    ) : (
                        <div className="mx_FlashThumbnailPicker_thumbnail">
                            <span>{status}</span>
                        </div>
                    )}
                    {picture && (
                        <div className="mx_FlashThumbnailPicker_zoom">
                            <AccessibleButton
                                kind="icon"
                                title={_t("action|zoom_out")}
                                onClick={() => onZoom(1 / ZOOM_STEP)}
                                disabled={picture.view.zoom <= minZoom(picture)}
                            >
                                <ZoomOutIcon />
                            </AccessibleButton>
                            <AccessibleButton
                                kind="icon"
                                title={_t("action|zoom_in")}
                                onClick={() => onZoom(ZOOM_STEP)}
                                disabled={picture.view.zoom >= MAX_ZOOM}
                            >
                                <ZoomInIcon />
                            </AccessibleButton>
                        </div>
                    )}
                    <AccessibleButton
                        kind="secondary"
                        className="mx_FlashThumbnailPicker_useFrame"
                        onClick={() => void onUseThisFrame()}
                        disabled={!archive || failed}
                    >
                        <ArrowLeftIcon />
                        {_t("upload_file|flash_thumbnail_use_frame")}
                    </AccessibleButton>
                    <AccessibleButton kind="secondary" onClick={() => fileInput.current?.click()}>
                        {_t("upload_file|flash_thumbnail_choose_image")}
                    </AccessibleButton>
                    {picture && (
                        <AccessibleButton kind="link_inline" onClick={onNone}>
                            {_t("upload_file|flash_thumbnail_remove")}
                        </AccessibleButton>
                    )}
                    <input
                        ref={fileInput}
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(ev) => void onImageChosen(ev)}
                    />
                </div>
            </div>
        </div>
    );
}

/**
 * The thumbnail: a square window onto the picture, dragged to move it and scrolled (or the zoom
 * buttons beside it) to zoom. The arrow keys move it too, and + and - zoom.
 */
function ThumbnailWindow({
    picture,
    setView,
}: {
    picture: Picture;
    setView: (change: (picture: Picture) => ThumbnailView) => void;
}): JSX.Element {
    const ref = useRef<HTMLDivElement>(null);
    const [boxSize, setBoxSize] = useState(0);
    useLayoutEffect(() => {
        const box = ref.current;
        if (!box) return;
        setBoxSize(box.clientWidth);
        const observer = new ResizeObserver(() => setBoxSize(box.clientWidth));
        observer.observe(box);
        return () => observer.disconnect();
    }, []);

    /** On-screen pixels per picture pixel, for `view`. */
    const scaleOf = useCallback((p: Picture, view: ThumbnailView): number => boxSize / windowSide(p, view), [boxSize]);

    const drag = useRef<{ x: number; y: number }>(undefined);
    const [dragging, setDragging] = useState(false);
    const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY };
        setDragging(true);
    };
    const onPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
        const last = drag.current;
        if (!last || !boxSize) return;
        const dx = e.clientX - last.x;
        const dy = e.clientY - last.y;
        drag.current = { x: e.clientX, y: e.clientY };
        setView((p) => {
            const scale = scaleOf(p, p.view);
            return { ...p.view, x: p.view.x - dx / scale, y: p.view.y - dy / scale };
        });
    };
    const onPointerUp = (): void => {
        drag.current = undefined;
        setDragging(false);
    };

    // Scrolling zooms, rather than scrolling the dialog: a listener of its own, as React's can't stop that.
    useEffect(() => {
        const box = ref.current;
        if (!box) return;
        const onWheel = (e: WheelEvent): void => {
            e.preventDefault();
            const factor = Math.pow(ZOOM_STEP, -Math.sign(e.deltaY));
            setView((p) => ({ ...p.view, zoom: p.view.zoom * factor }));
        };
        box.addEventListener("wheel", onWheel, { passive: false });
        return () => box.removeEventListener("wheel", onWheel);
    }, [setView]);

    const onKeyDown = (e: React.KeyboardEvent): void => {
        const step = windowSide(picture, picture.view) / 10;
        const moves: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step],
        };
        if (moves[e.key]) {
            const [dx, dy] = moves[e.key];
            setView((p) => ({ ...p.view, x: p.view.x + dx, y: p.view.y + dy }));
        } else if (e.key === "+" || e.key === "=") {
            setView((p) => ({ ...p.view, zoom: p.view.zoom * ZOOM_STEP }));
        } else if (e.key === "-") {
            setView((p) => ({ ...p.view, zoom: p.view.zoom / ZOOM_STEP }));
        } else {
            return;
        }
        e.preventDefault();
    };

    const { view } = picture;
    const scale = scaleOf(picture, view);
    const side = windowSide(picture, view);
    // Nothing to move when the whole picture shows.
    const movable = side < picture.width || side < picture.height;
    return (
        <div
            ref={ref}
            className={classNames("mx_FlashThumbnailPicker_thumbnail", "mx_FlashThumbnailPicker_window", {
                "mx_FlashThumbnailPicker_window--movable": movable,
                "mx_FlashThumbnailPicker_window--dragging": dragging,
            })}
            role="img"
            aria-label={_t("upload_file|flash_thumbnail_window")}
            title={_t("upload_file|flash_thumbnail_window")}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={onKeyDown}
        >
            {boxSize > 0 && (
                <img
                    src={picture.url}
                    alt=""
                    draggable={false}
                    style={{
                        left: boxSize / 2 - view.x * scale,
                        top: boxSize / 2 - view.y * scale,
                        width: picture.width * scale,
                        height: picture.height * scale,
                    }}
                />
            )}
        </div>
    );
}
