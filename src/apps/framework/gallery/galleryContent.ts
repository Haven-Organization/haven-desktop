/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { type IContent, MatrixEvent, MsgType } from "matrix-js-sdk/src/matrix";
import { type ImageContent } from "matrix-js-sdk/src/types";

import { shouldImageFallbackToFileBody } from "../../../../element-web/apps/web/src/utils/media/imageEvents";

/**
 * MSC4274: one message holding several files, in its `itemtypes`. Its unstable name is what apps
 * send until the proposal is accepted.
 */
export const GALLERY_MSGTYPE = "m.gallery";
export const GALLERY_MSGTYPE_UNSTABLE = "dm.filament.gallery";

export type GalleryItemKind = "image" | "video" | "audio" | "file";

export interface GalleryItem {
    key: string;
    kind: GalleryItemKind;
    /**
     * The file as a message of its own, for everything that takes one (downloading, decrypting, the
     * image viewer). For a gallery's file it's made up, with the gallery's own ID and sender.
     */
    event: MatrixEvent;
}

const KIND_OF_MSGTYPE: Record<string, GalleryItemKind> = {
    [MsgType.Image]: "image",
    [MsgType.Video]: "video",
    [MsgType.Audio]: "audio",
    [MsgType.File]: "file",
};

const MSGTYPE_OF_KIND: Record<GalleryItemKind, MsgType> = {
    image: MsgType.Image,
    video: MsgType.Video,
    audio: MsgType.Audio,
    file: MsgType.File,
};

export function isGalleryMsgtype(msgtype: unknown): boolean {
    return msgtype === GALLERY_MSGTYPE || msgtype === GALLERY_MSGTYPE_UNSTABLE;
}

/**
 * What a file can be shown as, or undefined for something that isn't one.
 *
 * @param byMimetype - Whether a plain file that says it's an image or a video counts as one, as
 *     Social shows them (bridges send theirs that way).
 */
export function mediaKindOf(content: IContent, type: unknown, byMimetype = false): GalleryItemKind | undefined {
    const url = content.file?.url ?? content.url;
    if (typeof url !== "string" || !url.startsWith("mxc://")) return undefined;
    let kind = typeof type === "string" ? KIND_OF_MSGTYPE[type] : undefined;
    if (!kind) return undefined;

    const mimetype = content.info?.mimetype;
    const major = typeof mimetype === "string" ? mimetype.split("/")[0] : undefined;
    if (kind === "file" && byMimetype && (major === "image" || major === "video")) kind = major;
    // As for a message of its own, one that says it's something else is only offered as a file.
    if ((kind === "image" || kind === "video") && major && major !== "image" && major !== "video") return "file";
    if (kind === "image" && shouldImageFallbackToFileBody(content as ImageContent, !!content.file)) return "file";
    return kind;
}

/** Whether it goes in the grid, rather than below it. */
export function isVisual(item: GalleryItem): boolean {
    return item.kind === "image" || item.kind === "video";
}

const knownItems = new WeakMap<unknown[], GalleryItem[]>();

/**
 * The files of a gallery, in order. Empty if `content` isn't a gallery.
 *
 * @param event - The message the gallery is in. An edit changes its content, so that's passed too.
 */
export function getGalleryItems(event: MatrixEvent, content: IContent = event.getContent()): GalleryItem[] {
    if (!isGalleryMsgtype(content.msgtype) || !Array.isArray(content.itemtypes)) return [];
    // The same items each time, so that what shows them doesn't load them again. By the list itself,
    // as Social copies the content around it.
    const known = knownItems.get(content.itemtypes);
    if (known) return known;

    const items: GalleryItem[] = [];
    content.itemtypes.forEach((raw: unknown, i: number) => {
        if (!raw || typeof raw !== "object") return;
        const { itemtype, ...file } = raw as IContent;
        const kind = mediaKindOf(file, itemtype);
        if (!kind) return;
        const itemEvent = new MatrixEvent({
            type: "m.room.message",
            event_id: event.getId(),
            room_id: event.getRoomId(),
            sender: event.getSender(),
            origin_server_ts: event.getTs(),
            content: {
                ...file,
                body: typeof file.body === "string" ? file.body : "",
                msgtype: MSGTYPE_OF_KIND[kind],
            },
        });
        itemEvent.sender = event.sender;
        items.push({ key: `${event.getId()}-${i}`, kind, event: itemEvent });
    });
    knownItems.set(content.itemtypes, items);
    return items;
}

/** Whether two galleries hold the same files, for a post's copy in a repost of it. True if neither is one. */
export function hasSameGalleryFiles(a: IContent | undefined, b: IContent | undefined): boolean {
    const filesOf = (content: IContent | undefined): IContent[] =>
        isGalleryMsgtype(content?.msgtype) && Array.isArray(content?.itemtypes) ? content.itemtypes : [];
    const files = filesOf(a);
    const others = filesOf(b);
    return (
        files.length === others.length &&
        files.every((file, i) => {
            const other = others[i];
            const url = file?.file?.url ?? file?.url;
            if (url && url === (other?.file?.url ?? other?.url)) return true;
            // A bridge uploads its own copy: the same type and size is as close as it gets.
            const [info, otherInfo] = [file?.info, other?.info];
            return (
                !!info?.mimetype &&
                info.mimetype === otherInfo?.mimetype &&
                !!info.w &&
                info.w === otherInfo.w &&
                !!info.h &&
                info.h === otherInfo.h
            );
        })
    );
}

/** Each message as the one file it holds. */
export function getItemsOfMessages(events: MatrixEvent[]): GalleryItem[] {
    return events.flatMap((event) => {
        const content = event.getContent();
        const kind = mediaKindOf(content, content.msgtype, true);
        if (!kind) return [];
        let itemEvent = event;
        if (content.msgtype !== MSGTYPE_OF_KIND[kind]) {
            // A picture sent as a plain file: shown as the picture.
            itemEvent = new MatrixEvent({
                ...event.event,
                type: "m.room.message",
                content: { ...content, msgtype: MSGTYPE_OF_KIND[kind] },
            });
            itemEvent.sender = event.sender;
        }
        return [{ key: event.getId()!, kind, event: itemEvent }];
    });
}

/** The most tiles a grid has. With more files than this, the last tile stands for the rest. */
export const MAX_TILES = 10;

/** How many tiles go in each row, top to bottom. Three are laid out as one large beside two small. */
export function galleryRows(tiles: number): number[] {
    const first = tiles % 3;
    if (tiles === 4) return [2, 2];
    return [...(first ? [first] : []), ...Array<number>(Math.floor(tiles / 3)).fill(3)];
}
