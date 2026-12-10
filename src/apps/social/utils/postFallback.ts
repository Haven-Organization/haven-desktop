/*
 * Social Overlay - postFallback
 *
 * How a repost, quote post or cross-posted reply sent as m.room.message reads in a client that
 * knows nothing of MSC4501: the same "🔁 reposted X's post:" and "⤵️ Reply to X's post:" header
 * lines Haven's bridges put on theirs, so a post looks the same in a room timeline whether Haven or
 * a bridge made it. body/formatted_body carry that fuller version, and MSC4501's
 * social.body/social.formatted_body the post's own text alone, for a social client.
 *
 * Not for an MSC4501 social.post event: a client that shows those knows what a repost is, and
 * MSC4501 doesn't allow social.body/social.formatted_body on them.
 *
 * Kept identical to the bridges' own (matrix-appservice-activitypub's inbox_dispatch.py and
 * note_mirroring.py, matrix-appservice-atproto's post_mirroring.py). The Fediverse bridge finds a
 * quote's own words by the "\n\n🔁 reposted " line in body, so that line must stay as it is.
 */

import { MsgType } from "matrix-js-sdk/src/matrix";

import { resolvePostBody } from "./postBody";
import { MSC4501_BODY_KEY, MSC4501_FORMATTED_BODY_KEY, MSC4501_RELATES_TO_KEY } from "./room-classifier";

export const REPOST_HEADER_EMOJI = "\u{1F501}";
export const REPLY_HEADER_EMOJI = "⤵️";

const HTML_FORMAT = "org.matrix.custom.html";
const MEDIA_MSGTYPES = new Set<string>([MsgType.Image, MsgType.Video, MsgType.Audio, MsgType.File]);
/** What a repost's own content can be a copy of (content_inline): a text, emote, notice or media post. */
const INLINE_MSGTYPES = new Set<string>([MsgType.Text, MsgType.Emote, MsgType.Notice, ...MEDIA_MSGTYPES]);
/** A copied post's fields that make up the post itself: its media, not who sent it or how. */
const INLINE_MEDIA_KEYS = ["url", "file", "info", "filename"];

/** The post a repost, quote or cross-posted reply is about: its relates_to block's fields. */
export interface RelatedPost {
    event_id: string;
    room_id: string;
    sender: string;
    displayname?: string;
    via?: string[];
    /** The related post's content, when the relation carries a copy of it. */
    content?: Record<string, unknown>;
}

export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** A matrix.to link to the post, with its via servers: what a repost's body is, per MSC4501. */
export function postPermalink(post: Pick<RelatedPost, "room_id" | "event_id" | "via">): string {
    const via = (post.via ?? []).map((server) => `via=${encodeURIComponent(server)}`).join("&");
    return `https://matrix.to/#/${post.room_id}/${post.event_id}${via ? `?${via}` : ""}`;
}

function authorName(post: RelatedPost): string {
    return post.displayname || post.sender;
}

function authorHtml(post: RelatedPost): string {
    return `<a href="https://matrix.to/#/${escapeHtml(post.sender)}">${escapeHtml(authorName(post))}</a>`;
}

function postLinkHtml(post: RelatedPost): string {
    return `<a href="${escapeHtml(postPermalink(post))}">post</a>`;
}

/** Plain text as HTML, line breaks kept. */
function textHtml(text: string): string {
    return escapeHtml(text).replace(/\n/g, "<br>");
}

/**
 * A post's own words, plain and as HTML ("" for none): its social.body/social.formatted_body if it
 * has them, else body/formatted_body. A media post's body is only a caption when it differs from
 * the file's name.
 */
export function ownText(content: Record<string, unknown> | undefined): { text: string; html: string } {
    const resolved = resolvePostBody(content ?? {});
    let text = typeof resolved.body === "string" ? resolved.body : "";
    if (MEDIA_MSGTYPES.has(String(resolved.msgtype)) && content?.[MSC4501_BODY_KEY] === undefined) {
        const filename = typeof resolved.filename === "string" ? resolved.filename : undefined;
        if (filename === undefined || text === filename) text = "";
    }
    if (!text.trim()) return { text: "", html: "" };
    const html =
        resolved.format === HTML_FORMAT && typeof resolved.formatted_body === "string" && resolved.formatted_body
            ? resolved.formatted_body
            : textHtml(text);
    return { text, html };
}

/** "> " before every line, plain text's blockquote. */
function quoteLines(text: string): string {
    return text
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
}

/**
 * Whether a plain repost of `content` can be sent as a copy of it (content_inline), as the bridges
 * send theirs, so a client without MSC4501 shows its media too: a text or media post with words or
 * media of its own. That includes a quote post, whose copy has its words and media but not its own
 * relation (one event carries one): what it quoted stays a click away through the post's link.
 * A plain repost of something else has nothing of its own to copy, so it keeps a separate copy of
 * the post in the relation.
 */
export function canRepostInline(content: Record<string, unknown> | undefined): boolean {
    if (!content || !INLINE_MSGTYPES.has(String(content.msgtype))) return false;
    if (content[MSC4501_RELATES_TO_KEY] === undefined) return true;
    if (MEDIA_MSGTYPES.has(String(content.msgtype))) return true;
    // A plain repost's body is only a link to what it reposted, not words of its own.
    const text = ownText(content).text.trim();
    return !!text && !/^(https:\/\/matrix\.to\/#\/|matrix:)\S*$/.test(text);
}

/**
 * The content of a plain repost (no words of the reposter's own) of `post`, without its relates_to
 * block: a permalink as body, as MSC4501 asks, and the header line and the post as formatted_body.
 * `inline` makes it a copy of the post (its media included, and its words as social.body), for a
 * relation with content_inline; otherwise it has no words of its own in a social client (empty
 * social.body and social.formatted_body), the post being in the relation's content.
 */
export function plainRepostContent(post: RelatedPost, inline: boolean): Record<string, unknown> {
    const { text, html } = ownText(post.content);
    const permalink = postPermalink(post);
    const msgtype = String(post.content?.msgtype);
    const content: Record<string, unknown> = {
        msgtype: inline && MEDIA_MSGTYPES.has(msgtype) ? msgtype : MsgType.Text,
        body: permalink,
        format: HTML_FORMAT,
        formatted_body:
            `<p>${REPOST_HEADER_EMOJI} reposted ${authorHtml(post)}'s ${postLinkHtml(post)}:</p>` +
            (html ? `<blockquote>${html}</blockquote>` : ""),
    };
    // The post's page on its own site (a bridged post's original), kept as the bridges keep it.
    if (typeof post.content?.external_url === "string") content.external_url = post.content.external_url;
    if (inline) {
        if (MEDIA_MSGTYPES.has(msgtype)) {
            for (const key of INLINE_MEDIA_KEYS) {
                if (post.content?.[key] !== undefined) content[key] = post.content[key];
            }
            // The file's name, now that body is the permalink.
            if (content.filename === undefined && typeof post.content?.body === "string") {
                content.filename = post.content.body;
            }
        }
        if (text) {
            content[MSC4501_BODY_KEY] = text;
            content[MSC4501_FORMATTED_BODY_KEY] = html;
        }
    } else {
        content[MSC4501_BODY_KEY] = "";
        content[MSC4501_FORMATTED_BODY_KEY] = "";
    }
    return content;
}

/**
 * Puts a quote post's "🔁 reposted X's post:" lines after its own words in `content`'s
 * body/formatted_body, keeping its own words as social.body/social.formatted_body. Content without
 * words of its own (media alone) is left as it is.
 */
export function addQuoteFallback(content: Record<string, unknown>, post: RelatedPost): void {
    const own = ownText(content);
    if (!own.text) return;
    const quoted = ownText(post.content);
    const permalink = postPermalink(post);
    content[MSC4501_BODY_KEY] = own.text;
    content[MSC4501_FORMATTED_BODY_KEY] = own.html;
    content.body =
        `${own.text}\n\n${REPOST_HEADER_EMOJI} reposted ${authorName(post)}'s post:` +
        (quoted.text ? `\n${quoteLines(quoted.text)}` : "") +
        `\n${permalink}`;
    content.format = HTML_FORMAT;
    content.formatted_body =
        own.html +
        `<p>${REPOST_HEADER_EMOJI} reposted ${authorHtml(post)}'s ${postLinkHtml(post)}:</p>` +
        (quoted.html ? `<blockquote>${quoted.html}</blockquote>` : "");
}

/**
 * Puts a cross-posted reply's "⤵️ Reply to X's post:" line before its own words in `content`'s
 * body/formatted_body, and a link to the post after them in body, keeping its own words as
 * social.body/social.formatted_body. Content without words of its own is left as it is.
 */
export function addReplyFallback(content: Record<string, unknown>, post: RelatedPost): void {
    const own = ownText(content);
    if (!own.text) return;
    content[MSC4501_BODY_KEY] = own.text;
    content[MSC4501_FORMATTED_BODY_KEY] = own.html;
    content.body = `${REPLY_HEADER_EMOJI} Reply to ${authorName(post)}'s post:\n\n${own.text}\n\n${postPermalink(post)}`;
    content.format = HTML_FORMAT;
    content.formatted_body =
        `<p>${REPLY_HEADER_EMOJI} Reply to ${authorHtml(post)}'s ${postLinkHtml(post)}:</p>` + own.html;
}
