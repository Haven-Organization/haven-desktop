/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { MatrixEvent } from "matrix-js-sdk/src/matrix";

import { galleryRows, getGalleryItems, getItemsOfMessages, hasSameGalleryFiles } from "./galleryContent";

const image = { itemtype: "m.image", body: "a.png", url: "mxc://x/a", info: { mimetype: "image/png", w: 4, h: 3 } };

function gallery(itemtypes: unknown, msgtype = "m.gallery"): MatrixEvent {
    return new MatrixEvent({
        type: "m.room.message",
        event_id: "$g",
        room_id: "!r",
        sender: "@a:x",
        content: { msgtype, body: "", itemtypes },
    });
}

describe("galleryRows", () => {
    it("lays out each number of files as Discord does", () => {
        const layouts = Array.from({ length: 10 }, (_, i) => galleryRows(i + 1).join("+"));
        expect(layouts).toEqual(["1", "2", "3", "2+2", "2+3", "3+3", "1+3+3", "2+3+3", "3+3+3", "1+3+3+3"]);
    });
});

describe("getGalleryItems", () => {
    it.each(["m.gallery", "dm.filament.gallery"])("makes a message of each file of an %s", (msgtype) => {
        const items = getGalleryItems(
            gallery([image, { ...image, itemtype: "m.file", info: { mimetype: "application/pdf" } }], msgtype),
        );
        expect(items.map((item) => item.kind)).toEqual(["image", "file"]);
        expect(items[0].event.getContent()).toMatchObject({ msgtype: "m.image", url: "mxc://x/a" });
        expect(items[0].event.getId()).toBe("$g");
    });

    it("leaves out what isn't a file", () => {
        const bad = [null, "x", {}, { ...image, url: "https://x/a.png" }, { ...image, itemtype: "m.text" }, image];
        expect(getGalleryItems(gallery(bad))).toHaveLength(1);
        expect(getGalleryItems(gallery("x"))).toEqual([]);
        expect(getGalleryItems(gallery([image], "m.text"))).toEqual([]);
    });

    it("only offers as a file what says it's not a picture", () => {
        const [item] = getGalleryItems(gallery([{ ...image, info: { mimetype: "text/html" } }]));
        expect(item.kind).toBe("file");
    });

    it("gives the same items for a copy of the content", () => {
        const event = gallery([image]);
        expect(getGalleryItems(event, { ...event.getContent() })).toBe(getGalleryItems(event));
    });
});

describe("getItemsOfMessages", () => {
    it("shows a picture sent as a plain file as a picture", () => {
        const event = new MatrixEvent({
            type: "m.room.message",
            event_id: "$1",
            content: { ...image, msgtype: "m.file" },
        });
        const [item] = getItemsOfMessages([event]);
        expect(item.kind).toBe("image");
        expect(item.event.getContent().msgtype).toBe("m.image");
        expect(item.event.getId()).toBe("$1");
    });
});

describe("hasSameGalleryFiles", () => {
    const of = (...itemtypes: object[]): object => ({ msgtype: "m.gallery", itemtypes });

    it("tells a changed copy from a genuine one", () => {
        expect(hasSameGalleryFiles(of(image), of(image))).toBe(true);
        // Uploaded again by a bridge
        expect(hasSameGalleryFiles(of({ ...image, url: "mxc://y/b" }), of(image))).toBe(true);
        expect(hasSameGalleryFiles(of({ ...image, url: "mxc://y/b", info: {} }), of(image))).toBe(false);
        expect(hasSameGalleryFiles(of(image, image), of(image))).toBe(false);
        expect(hasSameGalleryFiles(of(image), { msgtype: "m.text" })).toBe(false);
        expect(hasSameGalleryFiles({ msgtype: "m.text" }, undefined)).toBe(true);
    });
});
