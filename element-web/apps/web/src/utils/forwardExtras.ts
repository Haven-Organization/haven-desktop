/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { EventType, MsgType, type IContent } from "matrix-js-sdk/src/matrix";

/** Haven: what the Forward dialog's "Body" option covers. */
const BODY_KEYS = new Set(["body", "format", "formatted_body", "m.mentions", "m.text", "org.matrix.msc1767.text"]);

/** Haven: what the "Image"/"Video"/... option covers: the file and the information that goes with it. */
const ATTACHMENT_KEYS = new Set([
    "msgtype",
    "url",
    "file",
    "info",
    "filename",
    "m.file",
    "org.matrix.msc1767.file",
    "org.matrix.msc1767.image",
    "org.matrix.msc1767.video",
    "org.matrix.msc1767.audio",
    "org.matrix.msc3245.voice",
    "io.element.voice",
]);

/** The message types whose content is only a body and maybe a file, so anything else is extra. */
const PLAIN_MSGTYPES: string[] = [
    MsgType.Text,
    MsgType.Notice,
    MsgType.Emote,
    MsgType.Image,
    MsgType.Video,
    MsgType.Audio,
    MsgType.File,
];

/**
 * Haven: the keys of a message being forwarded that are neither its body nor its file: the
 * extra data that travels with it, such as a Social post's org.matrix.msc4501.social.relates_to.
 * The Forward dialog's "Other" option decides whether they go along. Only plain messages have
 * any: other kinds of event (locations, stickers, polls) need all of their content.
 */
export function forwardExtraKeys(type: string, content: IContent): string[] {
    if (type !== EventType.RoomMessage || !PLAIN_MSGTYPES.includes(content.msgtype!)) return [];
    return Object.keys(content).filter((key) => !BODY_KEYS.has(key) && !ATTACHMENT_KEYS.has(key));
}

/** The content without the given keys. */
export function withoutKeys(content: IContent, keys: string[]): IContent {
    if (!keys.length) return content;
    return Object.fromEntries(Object.entries(content).filter(([key]) => !keys.includes(key))) as IContent;
}
