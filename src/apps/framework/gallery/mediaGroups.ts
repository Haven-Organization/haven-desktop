/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { createContext } from "react";
import { EventStatus, EventType, type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { getPerMessageProfile } from "../../../../element-web/apps/web/src/utils/PerMessageProfile";
import { mediaKindOf } from "./galleryContent";

/**
 * Pictures and videos someone posted one after another, without captions, shown together as a
 * gallery would be.
 */
export interface MediaGroup {
    /** The messages, oldest first. The group shows as the first of them. */
    events: MatrixEvent[];
    /** Shows them as the separate messages they are. Left out where that can't be done. */
    onExpand?: () => void;
}

/** The group the message inside shows as, if it's the first of one. */
export const MediaGroupContext = createContext<MediaGroup | null>(null);

/** The longest between two messages of a group. The same as for messages under one name. */
const MAX_INTERVAL_MS = 5 * 60 * 1000;

interface GroupOptions {
    /** Whether messages in a thread count. */
    inThread?: boolean;
    /** Whether a plain file that says it's an image or a video counts as one, as in Social. */
    byMimetype?: boolean;
}

/** Whether a message is only a picture or a video: no caption, not a reply, and sent. */
export function isGroupableMedia(event: MatrixEvent, { inThread, byMimetype }: GroupOptions = {}): boolean {
    if (event.getType() !== EventType.RoomMessage || event.isRedacted() || event.isDecryptionFailure()) return false;
    // One that's still sending, or failed to, shows that on a tile of its own.
    if (event.status && event.status !== EventStatus.SENT) return false;

    const content = event.getContent();
    const kind = mediaKindOf(content, content.msgtype, byMimetype);
    if (kind !== "image" && kind !== "video") return false;
    if (content.formatted_body || (content.filename && content.body && content.filename !== content.body)) return false;

    // Read from the message as sent: an edit leaves the relation out.
    const relation = event.getWireContent()["m.relates_to"];
    if (!relation) return true;
    if (relation.rel_type !== "m.thread") return !relation.rel_type && !relation["m.in_reply_to"];
    return !!inThread && (!relation["m.in_reply_to"] || relation.is_falling_back === true);
}

/** Whether `next`, the message after `prev`, can be shown together with it. */
export function canGroupMedia(prev: MatrixEvent, next: MatrixEvent, options?: GroupOptions): boolean {
    return (
        prev.getSender() === next.getSender() &&
        Math.abs(next.getTs() - prev.getTs()) <= MAX_INTERVAL_MS &&
        isGroupableMedia(prev, options) &&
        isGroupableMedia(next, options) &&
        JSON.stringify(getPerMessageProfile(prev)) === JSON.stringify(getPerMessageProfile(next))
    );
}

/** The messages of the groups the user expanded, by ID. Kept until the app is reloaded. */
const expanded = new Set<string>();

export function isMediaGroupExpanded(events: MatrixEvent[]): boolean {
    return events.some((event) => expanded.has(event.getId()!));
}

export function setMediaGroupExpanded(events: MatrixEvent[], isExpanded: boolean): void {
    for (const event of events) {
        if (isExpanded) expanded.add(event.getId()!);
        else expanded.delete(event.getId()!);
    }
}
