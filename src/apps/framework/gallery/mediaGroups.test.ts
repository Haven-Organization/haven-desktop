/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { EventStatus, MatrixEvent } from "matrix-js-sdk/src/matrix";

import { canGroupMedia, isGroupableMedia } from "./mediaGroups";

const picture = { msgtype: "m.image", body: "a.png", url: "mxc://x/a", info: { mimetype: "image/png" } };

function message(content: object = {}, { ts = 0, sender = "@a:x" } = {}): MatrixEvent {
    return new MatrixEvent({
        type: "m.room.message",
        event_id: `$${Math.random()}`,
        room_id: "!r",
        sender,
        origin_server_ts: ts,
        content: { ...picture, ...content },
    });
}

describe("isGroupableMedia", () => {
    it("takes a picture or video without a caption", () => {
        expect(isGroupableMedia(message())).toBe(true);
        expect(isGroupableMedia(message({ filename: "a.png" }))).toBe(true);
        expect(isGroupableMedia(message({ msgtype: "m.video", info: { mimetype: "video/mp4" } }))).toBe(true);
    });

    it("leaves out everything else", () => {
        expect(isGroupableMedia(message({ filename: "a.png", body: "Look at this" }))).toBe(false);
        expect(isGroupableMedia(message({ msgtype: "m.text", url: undefined }))).toBe(false);
        expect(isGroupableMedia(message({ msgtype: "m.audio", info: {} }))).toBe(false);
        expect(isGroupableMedia(message({ "m.relates_to": { "m.in_reply_to": { event_id: "$1" } } }))).toBe(false);
    });

    it("leaves out one that's sending or failed", () => {
        const event = message();
        event.setStatus(EventStatus.SENDING);
        expect(isGroupableMedia(event)).toBe(false);
        event.setStatus(EventStatus.NOT_SENT);
        expect(isGroupableMedia(event)).toBe(false);
    });

    it("tells a thread's fallback from a reply in it", () => {
        const relation = { "rel_type": "m.thread", "event_id": "$1", "m.in_reply_to": { event_id: "$2" } };
        const inThread = message({ "m.relates_to": { ...relation, is_falling_back: true } });
        expect(isGroupableMedia(inThread)).toBe(false);
        expect(isGroupableMedia(inThread, { inThread: true })).toBe(true);
        expect(isGroupableMedia(message({ "m.relates_to": relation }), { inThread: true })).toBe(false);
    });

    it("takes a picture sent as a plain file only when asked to", () => {
        expect(isGroupableMedia(message({ msgtype: "m.file" }))).toBe(false);
        expect(isGroupableMedia(message({ msgtype: "m.file" }), { byMimetype: true })).toBe(true);
    });
});

describe("canGroupMedia", () => {
    it("needs the same sender, soon after", () => {
        expect(canGroupMedia(message(), message({}, { ts: 60_000 }))).toBe(true);
        expect(canGroupMedia(message(), message({}, { ts: 301_000 }))).toBe(false);
        expect(canGroupMedia(message(), message({}, { sender: "@b:x" }))).toBe(false);
    });

    it("needs the same per-message profile", () => {
        const as = (id: string): object => ({ "com.beeper.per_message_profile": { id, displayname: id } });
        expect(canGroupMedia(message(as("x")), message(as("x")))).toBe(true);
        expect(canGroupMedia(message(as("x")), message(as("y")))).toBe(false);
    });
});
