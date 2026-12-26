/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { type JSX, useEffect, useReducer, useState } from "react";
import classNames from "classnames";
import { Blurhash } from "react-blurhash";
import { EventType, MatrixEventEvent, type MatrixEvent, RelationType } from "matrix-js-sdk/src/matrix";
import { RelationsEvent } from "matrix-js-sdk/src/models/relations";
import { logger } from "matrix-js-sdk/src/logger";
import { ImageErrorIcon, PlaySolidIcon, VisibilityOnIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import { mediaFromMxc } from "../../../../element-web/apps/web/src/customisations/Media";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { aboveRightOf } from "../../../../element-web/apps/web/src/components/structures/ContextMenu";
import MessageContextMenu from "../../../../element-web/apps/web/src/components/views/context_menus/MessageContextMenu";
import { useMediaVisible } from "../../../../element-web/apps/web/src/hooks/useMediaVisible";
import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { _t } from "../../../../element-web/apps/web/src/languageHandler";
import { isMimeTypeAllowed } from "../../../../element-web/apps/web/src/utils/blobs";
import { getIsAnimated } from "../../../../element-web/apps/web/src/utils/Image";
import { BLURHASH_FIELD } from "../../../../element-web/apps/web/src/utils/image-media";
import { MediaEventHelper } from "../../../../element-web/apps/web/src/utils/MediaEventHelper";
import { isGifVideoEvent } from "../../../../element-web/apps/web/src/utils/media/gifVideos";
import { type RoomPermalinkCreator } from "../../../../element-web/apps/web/src/utils/permalinks/Permalinks";
import { type GalleryItem, galleryRows, MAX_TILES } from "./galleryContent";
import { openGalleryLightbox } from "./GalleryLightbox";

/** The size asked of the server for a picture, the one the timeline uses. */
const THUMBNAIL_WIDTH = 800;
const THUMBNAIL_HEIGHT = 600;

interface TileMedia {
    image?: string | null;
    video?: string | null;
}

function isAnimatedImage(item: GalleryItem): boolean {
    const info = item.event.getContent().info;
    return item.kind === "image" && (getIsAnimated(info) ?? info?.mimetype === "image/gif");
}

async function loadTile(
    helper: MediaEventHelper,
    item: GalleryItem,
    animate: boolean,
    playVideos = false,
): Promise<TileMedia> {
    const { media } = helper;
    if (item.kind === "video") {
        if (playVideos || (animate && isGifVideoEvent(item.event))) return { video: await helper.sourceUrl.value };
        if (media.hasThumbnail) return { image: await helper.thumbnailUrl.value };
        // Its first frame, which the browser can get without the rest unless it's encrypted.
        return media.isEncrypted ? {} : { video: media.srcHttp };
    }
    if (media.isEncrypted) {
        const mimetype = item.event.getContent().info?.mimetype ?? "";
        if (!isMimeTypeAllowed(mimetype)) return { image: await helper.thumbnailUrl.value };
        const animated = animate && isAnimatedImage(item);
        const thumbnail = !animated && media.hasThumbnail ? await helper.thumbnailUrl.value : null;
        return { image: thumbnail ?? (await helper.sourceUrl.value) };
    }
    if (helper.isFromLocalUpload || (animate && isAnimatedImage(item))) return { image: await helper.sourceUrl.value };
    return { image: media.getThumbnailOfSourceHttp(THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT) };
}

/** What a tile shows. Undefined while it loads, null if it can't be shown. */
function useTileMedia(
    item: GalleryItem,
    visible: boolean,
    animate: boolean,
    playVideos = false,
): [media: TileMedia | null | undefined, onError: () => void] {
    const [media, setMedia] = useState<TileMedia | null>();
    useEffect(() => {
        if (!visible) return;
        let cancelled = false;
        const helper = new MediaEventHelper(item.event);
        loadTile(helper, item, animate, playVideos).then(
            (loaded) => !cancelled && setMedia(loaded),
            (e) => {
                if (cancelled) return;
                logger.warn("Failed to load a gallery tile", e);
                setMedia(null);
            },
        );
        return () => {
            cancelled = true;
            helper.destroy();
        };
    }, [item, visible, animate, playVideos]);

    const onError = (): void => {
        // The server may not be able to make a thumbnail of it, so try the picture itself.
        const { file, url } = item.event.getContent();
        const source = !file && item.kind === "image" ? mediaFromMxc(url).srcHttp : null;
        setMedia(source && media?.image !== source ? { image: source } : null);
    };
    return [visible ? media : undefined, onError];
}

/** The reactions to a message, by reaction. */
function useReactions(event: MatrixEvent, enabled: boolean): { key: string; count: number }[] {
    const client = useMatrixClientContext();
    const [, update] = useReducer((n: number) => n + 1, 0);
    const relations = enabled
        ? client
              .getRoom(event.getRoomId())
              ?.relations?.getChildEventsForEvent(event.getId()!, RelationType.Annotation, EventType.Reaction)
        : undefined;
    useEffect(() => {
        if (!enabled) return;
        event.on(MatrixEventEvent.RelationsCreated, update);
        relations?.on(RelationsEvent.Add, update);
        relations?.on(RelationsEvent.Remove, update);
        relations?.on(RelationsEvent.Redaction, update);
        return () => {
            event.off(MatrixEventEvent.RelationsCreated, update);
            relations?.off(RelationsEvent.Add, update);
            relations?.off(RelationsEvent.Remove, update);
            relations?.off(RelationsEvent.Redaction, update);
        };
    }, [event, enabled, relations]);
    return (relations?.getSortedAnnotationsByKey() ?? [])
        .map(([key, events]) => ({ key, count: events.size }))
        .filter(({ count }) => count > 0);
}

/** The reactions to one message of a group, on its tile: the group's own row only has the first's. */
function TileReactions({ event }: { event: MatrixEvent }): JSX.Element | null {
    const reactions = useReactions(event, true);
    if (!reactions.length) return null;
    return (
        <span className="haven_GalleryTile_reactions">
            {reactions.slice(0, 3).map(({ key }) => {
                const src = key.startsWith("mxc://") ? mediaFromMxc(key).getSquareThumbnailHttp(16) : null;
                return src ? <img key={key} src={src} alt="" /> : <span key={key}>{key}</span>;
            })}
            <span>{reactions.reduce((n, { count }) => n + count, 0)}</span>
        </span>
    );
}

interface TileProps {
    item: GalleryItem;
    className?: string;
    style?: React.CSSProperties;
    /** For the last tile of a grid with more files than tiles: how many it stands for. */
    more?: number;
    alwaysVisible?: boolean;
    showReactions?: boolean;
    onOpen: (tile: Element) => void;
    onContextMenu?: (ev: React.MouseEvent) => void;
    /**
     * Plays videos and GIFs silently on a loop, whatever the GIF setting says, so they stand out at
     * a glance without a badge (Social's Media tab).
     */
    autoplay?: boolean;
}

export function GalleryTile({
    item,
    className,
    style,
    more,
    alwaysVisible,
    showReactions,
    onOpen,
    onContextMenu,
    autoplay,
}: TileProps): JSX.Element {
    const [shown, setShown] = useMediaVisible(item.event);
    const visible = alwaysVisible || shown;
    const animate = useSettingValue("autoplayGifs") || !!autoplay;
    const [media, onError] = useTileMedia(item, visible, animate, autoplay);
    const { body, filename, info } = item.event.getContent();
    const isGif = isAnimatedImage(item) || (item.kind === "video" && isGifVideoEvent(item.event));
    const blurhash = info?.[BLURHASH_FIELD];
    const name = filename || body || _t(item.kind === "video" ? "common|video" : "common|image");

    let label = name;
    if (more) label = _t("timeline|m.gallery|more", { count: more });
    else if (!visible)
        label = _t(item.kind === "video" ? "timeline|m.video|show_video" : "timeline|m.image|show_image");

    const onClick = (ev: React.MouseEvent): void => {
        ev.preventDefault();
        ev.stopPropagation();
        if (visible || more) onOpen(ev.currentTarget);
        else setShown(true);
    };

    return (
        <button
            type="button"
            className={classNames("haven_GalleryTile", className)}
            style={style}
            aria-label={label}
            title={more ? undefined : name}
            onClick={onClick}
            onContextMenu={onContextMenu}
        >
            {typeof blurhash === "string" && !media && (
                <Blurhash hash={blurhash} width="100%" height="100%" resolutionX={32} resolutionY={32} />
            )}
            {media?.image && <img src={media.image} alt="" loading="lazy" draggable={false} onError={onError} />}
            {media?.video && (
                <video
                    // Without a time to start at, some browsers show nothing until it plays.
                    src={(isGif && animate) || autoplay ? media.video : `${media.video}#t=0.001`}
                    autoPlay={(isGif && animate) || autoplay}
                    loop
                    muted
                    playsInline
                    disablePictureInPicture
                    preload="metadata"
                    onError={onError}
                />
            )}
            {!more && !visible && <VisibilityOnIcon className="haven_GalleryTile_icon" />}
            {!more && media === null && <ImageErrorIcon className="haven_GalleryTile_icon" />}
            {!more && visible && item.kind === "video" && !isGif && !autoplay && media !== null && (
                <PlaySolidIcon className="haven_GalleryTile_icon haven_GalleryTile_play" />
            )}
            {!more && visible && isGif && !autoplay && <span className="haven_GalleryTile_gif">GIF</span>}
            {!more && showReactions && <TileReactions event={item.event} />}
            {!!more && <span className="haven_GalleryTile_more">{label}</span>}
        </button>
    );
}

interface Props {
    /** The pictures and videos, in order. */
    items: GalleryItem[];
    permalinkCreator?: RoomPermalinkCreator;
    /** Shows them even where the user hides media until asked for, as Social does. */
    alwaysVisible?: boolean;
    /** Each is a message of its own: they have their own reactions. */
    separateMessages?: boolean;
    /** Whether right-clicking one opens the message menu for it. Only for separate messages. */
    withMenus?: boolean;
}

/**
 * Pictures and videos in a grid that's always the same width: three to a row, with any left over
 * larger above them.
 */
export function GalleryGrid({
    items,
    permalinkCreator,
    alwaysVisible,
    separateMessages,
    withMenus,
}: Props): JSX.Element | null {
    const [menu, setMenu] = useState<{ event: MatrixEvent; position: DOMRect } | null>(null);
    const shown = items.slice(0, MAX_TILES);
    if (!shown.length) return null;

    const perRow = galleryRows(shown.length).flatMap((n) => Array<number>(n).fill(n));
    const info = items[0].event.getContent().info;
    // One on its own keeps its shape, within reason.
    const style =
        shown.length === 1 && info?.w > 0 && info?.h > 0
            ? { aspectRatio: String(Math.min(3, Math.max(0.75, info.w / info.h))) }
            : undefined;

    return (
        <div className="haven_GalleryGrid" data-tiles={shown.length}>
            {shown.map((item, i) => (
                <GalleryTile
                    key={item.key}
                    item={item}
                    className={`haven_GalleryTile_of${perRow[i]}`}
                    style={style}
                    more={i === MAX_TILES - 1 && items.length > MAX_TILES ? items.length - i : undefined}
                    alwaysVisible={alwaysVisible}
                    showReactions={separateMessages && i > 0}
                    onOpen={(tile) => openGalleryLightbox(items, i, tile, permalinkCreator)}
                    onContextMenu={
                        withMenus
                            ? (ev) => {
                                  ev.preventDefault();
                                  ev.stopPropagation();
                                  setMenu({ event: item.event, position: new DOMRect(ev.clientX, ev.clientY, 0, 0) });
                              }
                            : undefined
                    }
                />
            ))}
            {menu && (
                <MessageContextMenu
                    {...aboveRightOf(menu.position)}
                    mxEvent={menu.event}
                    permalinkCreator={permalinkCreator}
                    rightClick
                    onFinished={() => setMenu(null)}
                />
            )}
        </div>
    );
}
