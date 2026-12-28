/*
Copyright 2024, 2025 New Vector Ltd.
Copyright 2019 Michael Telatynski <7t3chguy@gmail.com>
Copyright 2019 The Matrix.org Foundation C.I.C.
Copyright 2017, 2018 New Vector Ltd
Copyright 2015, 2016 OpenMarket Ltd

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, type Key, type LegacyRef, type ReactNode } from "react";
import { sanitizeHtml, type HtmlSanitizeOptions } from "@element-hq/element-web-shared-utils";
import classNames from "classnames";
import { once } from "lodash";
import { decode } from "html-entities";
import { type IContent } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";
import escapeHtml from "escape-html";
import { getEmojiFromUnicode } from "@matrix-org/emojibase-bindings";
import { LINKIFIED_DATA_ATTRIBUTE } from "@element-hq/web-shared-components";

import SettingsStore from "./settings/SettingsStore";
import { stripHTMLReply, stripPlainReply } from "./utils/Reply";
import { sanitizeHtmlParams, transformTags, linkifyHtml } from "./Linkify";
import { graphemeSegmenter } from "./utils/strings";
import { getKatex } from "./utils/katex";

export { linkifyAndSanitizeHtml } from "./Linkify";
export { isUrlPermitted, sanitizeHtmlText } from "@element-hq/element-web-shared-utils";

// Anything outside the basic multilingual plane will be a surrogate pair
const SURROGATE_PAIR_PATTERN = /([\ud800-\udbff])([\udc00-\udfff])/;
// And there a bunch more symbol characters that emojibase has within the
// BMP, so this includes the ranges from 'letterlike symbols' to
// 'miscellaneous symbols and arrows' which should catch all of them
// (with plenty of false positives, but that's OK)
const SYMBOL_PATTERN = /([\u2100-\u2bff])/;

// Regex pattern for non-emoji characters that can appear in an "all-emoji" message
// (Zero-Width Space, other whitespace)
const EMOJI_SEPARATOR_REGEX = /[\u200B\s]/g;

/**
 * Regex for emoji. This includes any RGI_Emoji sequence followed by an optional
 * emoji presentation VS (U+FE0F), but not those sequences that are followed by
 * a text presentation VS (U+FE0E). We also count lone regional indicators
 * (U+1F1E6-U+1F1FF). Technically this regex produces false negatives for emoji
 * followed by U+FE0E when the emoji doesn't have a text variant, but in
 * practice this doesn't matter.
 *
 * Built on first use rather than at import, as compiling `\p{RGI_Emoji}` is slow enough to delay app startup.
 */
export const getEmojiRegex = once((): RegExp => {
    try {
        // Per our support policy, v mode is available to us, but we still don't
        // want the app to completely crash on older platforms. We use the
        // constructor here to avoid a syntax error on such platforms.
        return new RegExp("\\p{RGI_Emoji}(?!\\uFE0E)(?:(?<!\\uFE0F)\\uFE0F)?|[\\u{1f1e6}-\\u{1f1ff}]", "v");
    } catch {
        // v mode not supported; fall back to matching nothing
        return /(?!)/;
    }
});

const getBigEmojiRegex = once((): RegExp => {
    try {
        return new RegExp(`^(${getEmojiRegex().source})+$`, "iv");
    } catch {
        // Fall back, just like for getEmojiRegex
        return /(?!)/;
    }
});

// A message this long or longer skips the BIGEMOJI_REGEX check entirely (see its call site in
// bodyToNode) rather than ever running the regex on it - found 2026-07-20 profiling a real freeze
// that lasted several minutes with zero recovery, on a message consisting of thousands of repeated
// flag emoji mixed with a handful of HTML tags. `^(alternation)+$` against a long, mostly-but-not-
// entirely-matching string is a textbook catastrophic-backtracking (ReDoS) shape - unlike a thrown
// error (which the try/catch around this whole check already handles, added for an earlier,
// different pathological post that hit "Maximum call stack size exceeded"), runaway backtracking
// never throws, it just runs for an amount of time that blows up combinatorially with input length -
// no try/catch or iteration cap can bound it once started, it has to be avoided before calling exec()
// at all. A real "big emoji" message (the styling this check exists for) is a handful of emoji at
// most; nothing meaningful is lost by skipping the check past this length.
const BIGEMOJI_REGEX_MAX_LENGTH = 1000;

// Haven: far below BIGEMOJI_REGEX_MAX_LENGTH - isEmojiOnly is meant for a single reaction key
// (one emoji, even a long ZWJ family or flag sequence, is well under this), so anything longer
// isn't worth running the regex on at all.
const EMOJI_ONLY_MAX_LENGTH = 64;

/**
 * True when `text` consists only of emoji (any RGI emoji sequence, including skin-tone and ZWJ
 * variants). Unlike unicodeToShortcode, this doesn't depend on the emoji being in Element's
 * shortcode table, which leaves out skin-tone variants and anything newer than its emoji data.
 * Intended for short strings like reaction keys - returns false past EMOJI_ONLY_MAX_LENGTH.
 */
export function isEmojiOnly(text: string): boolean {
    if (!text || text.length > EMOJI_ONLY_MAX_LENGTH) return false;
    return getBigEmojiRegex().test(text);
}

/*
 * Return true if the given string contains emoji
 * Uses a much, much simpler regex than emojibase's so will give false
 * positives, but useful for fast-path testing strings to see if they
 * need emojification.
 */
function mightContainEmoji(str?: string): boolean {
    return !!str && (SURROGATE_PAIR_PATTERN.test(str) || SYMBOL_PATTERN.test(str));
}

/**
 * Returns the shortcode for an emoji character.
 *
 * @param {String} char The emoji character
 * @returns {String} The shortcode (such as :thumbup:)
 */
export function unicodeToShortcode(char: string): string {
    const shortcodes = getEmojiFromUnicode(char)?.shortcodes;
    return shortcodes?.length ? `:${shortcodes[0]}:` : "";
}

/*
 * Given an untrusted HTML string, return a React node with an sanitized version
 * of that HTML.
 * @param insaneHtml - the input to sanitize
 * @param className - an optional class name to apply to the element
 * @param sanitizeParams - the params to use for sanitization
 */
export function sanitizedHtmlNode(
    insaneHtml: string,
    className?: string,
    sanitizeParams: HtmlSanitizeOptions = sanitizeHtmlParams,
): ReactNode {
    const saneHtml = sanitizeHtml(insaneHtml, sanitizeParams);

    return <div dangerouslySetInnerHTML={{ __html: saneHtml }} dir="auto" className={className} />;
}

// this is the same as the above except with less rewriting
const composerSanitizeHtmlParams: HtmlSanitizeOptions = {
    ...sanitizeHtmlParams,
    transformTags: {
        // Composer quotes intentionally preserve the source link/media
        // presentation while shared URL validation still runs.
        "a": (tagName, attribs) => ({ tagName, attribs }),
        "img": (tagName, attribs) => ({ tagName, attribs }),
        "code": transformTags["code"],
        "*": transformTags["*"],
    },
};

// reduced set of allowed tags to avoid turning topics into Myspace
export const topicSanitizeHtmlParams: HtmlSanitizeOptions = {
    ...sanitizeHtmlParams,
    allowedTags: [
        "font", // custom to matrix for IRC-style font coloring
        "del", // for markdown
        "s",
        "a",
        "sup",
        "sub",
        "b",
        "i",
        "u",
        "strong",
        "em",
        "strike",
        "br",
        "div",
        "span",
        // Haven: custom emoji only (see transformTags.img below)
        "img",
    ],
    transformTags: {
        ...sanitizeHtmlParams.transformTags,
        // Haven: bridges put a profile bio's custom emoji in the topic's HTML (m.topic), marked
        // data-mx-emoticon as in messages, so those go through the same image handling. Any other
        // image is still not allowed in a topic; it shows as its alt text instead.
        img: (tagName, attribs) =>
            "data-mx-emoticon" in attribs
                ? transformTags.img(tagName, attribs)
                : { tagName: "span", attribs: {}, text: attribs.alt ?? "" },
    },
};

abstract class BaseHighlighter<T extends React.ReactNode> {
    public constructor(
        public highlightClass: string,
        public highlightLink?: string,
    ) {}

    /**
     * Apply the highlights to a section of text
     *
     * @param {string} safeSnippet The snippet of text to apply the highlights
     *     to. This input must be sanitised as it will be treated as HTML.
     * @param {string[]} safeHighlights A list of substrings to highlight,
     *     sorted by descending length.
     *
     * returns a list of results (strings for HtmlHighligher, react nodes for
     * TextHighlighter).
     */
    public applyHighlights(safeSnippet: string, safeHighlights: string[]): T[] {
        let lastOffset = 0;
        let offset: number;
        let nodes: T[] = [];

        const safeHighlight = safeHighlights[0];
        while ((offset = safeSnippet.toLowerCase().indexOf(safeHighlight.toLowerCase(), lastOffset)) >= 0) {
            // handle preamble
            if (offset > lastOffset) {
                const subSnippet = safeSnippet.substring(lastOffset, offset);
                nodes = nodes.concat(this.applySubHighlights(subSnippet, safeHighlights));
            }

            // do highlight. use the original string rather than safeHighlight
            // to preserve the original casing.
            const endOffset = offset + safeHighlight.length;
            nodes.push(this.processSnippet(safeSnippet.substring(offset, endOffset), true));

            lastOffset = endOffset;
        }

        // handle postamble
        if (lastOffset !== safeSnippet.length) {
            const subSnippet = safeSnippet.substring(lastOffset, undefined);
            nodes = nodes.concat(this.applySubHighlights(subSnippet, safeHighlights));
        }
        return nodes;
    }

    private applySubHighlights(safeSnippet: string, safeHighlights: string[]): T[] {
        if (safeHighlights[1]) {
            // recurse into this range to check for the next set of highlight matches
            return this.applyHighlights(safeSnippet, safeHighlights.slice(1));
        } else {
            // no more highlights to be found, just return the unhighlighted string
            return [this.processSnippet(safeSnippet, false)];
        }
    }

    protected abstract processSnippet(snippet: string, highlight: boolean): T;
}

class HtmlHighlighter extends BaseHighlighter<string> {
    /* highlight the given snippet if required
     *
     * snippet: content of the span; must have been sanitised
     * highlight: true to highlight as a search match
     *
     * returns an HTML string
     */
    protected processSnippet(snippet: string, highlight: boolean): string {
        if (!highlight) {
            // nothing required here
            return snippet;
        }

        let span = `<span class="${this.highlightClass}">${snippet}</span>`;

        if (this.highlightLink) {
            span = `<a href="${encodeURI(this.highlightLink)}">${span}</a>`;
        }
        return span;
    }
}

const emojiToHtmlSpan = (emoji: string): string =>
    `<span class='mx_Emoji' title='${unicodeToShortcode(emoji)}'>${emoji}</span>`;
const emojiToJsxSpan = (emoji: string, key: Key): JSX.Element => (
    <span key={key} className="mx_Emoji" title={unicodeToShortcode(emoji)}>
        {emoji}
    </span>
);

// Caps how many individual emoji this function will wrap in their own <span> (for hover-shortcode
// tooltips) per message - found 2026-07-20 profiling a real freeze: a single message consisting of
// thousands of repeated flag emoji (a 53KB formatted_body, one grapheme-segmenter iteration + regex
// test + shortcode lookup per emoji, all synchronous) pegged the main thread for minutes on render.
// This is a distinct failure mode from the existing pathological-content guard elsewhere in this
// file (a thrown stack overflow from deeply *nested* HTML) - flat repetition never throws, it's just
// slow, so that guard never catches it. Past this many emoji in one message, the rest of the message
// renders as plain text instead of continuing the per-grapheme loop - a message with this many
// distinct emoji has no real practical benefit from individual hover tooltips on the remainder
// anyway.
//
// Critically, once the cap is hit, the *rest of the raw message text is dropped too* (see below) -
// capping only the wrapping loop and still appending the true remainder (tens of thousands more
// characters for a message like the one that prompted this) doesn't actually fix the freeze: the
// browser's own text shaping/layout engine still has to render every one of those emoji glyphs once
// they land in the DOM as one huge text node, which is just as slow as the JS-side loop this caps -
// confirmed by a live repro that was STILL freezing for minutes after the wrapping-loop cap alone
// shipped.
const MAX_EMOJI_SUBSTITUTIONS_PER_MESSAGE = 500;

/**
 * Wraps emojis in <span> to style them separately from the rest of message. Consecutive emojis (and modifiers) are wrapped
 * in the same <span>.
 * @param {string} message the text to format
 * @param {boolean} isHtmlMessage whether the message contains HTML
 * @returns if isHtmlMessage is true, returns an array of strings, otherwise return an array of React Elements for emojis
 * and plain text for everything else
 */
export function formatEmojis(message: string | undefined, isHtmlMessage?: false): JSX.Element[];
export function formatEmojis(message: string | undefined, isHtmlMessage: true): string[];
export function formatEmojis(message: string | undefined, isHtmlMessage?: boolean): (JSX.Element | string)[] {
    const emojiToSpan = isHtmlMessage ? emojiToHtmlSpan : emojiToJsxSpan;
    const result: (JSX.Element | string)[] = [];
    if (!message) return result;

    let text = "";
    let key = 0;
    let emojiCount = 0;

    for (const data of graphemeSegmenter.segment(message)) {
        if (getEmojiRegex().test(data.segment)) {
            if (emojiCount >= MAX_EMOJI_SUBSTITUTIONS_PER_MESSAGE) {
                // Deliberately not `message.slice(data.index)` - see this cap's own comment above.
                // A short plain-text marker is also safe to append even mid-way through the
                // original HTML's tag structure (isHtmlMessage case): any tag left unclosed by
                // dropping the rest of the message (e.g. a wrapping <blockquote> whose closing tag
                // was past this cut point) is auto-closed by the browser's own tolerant HTML
                // parsing when this eventually gets inserted via dangerouslySetInnerHTML, same as
                // any other truncated HTML fragment - not a real breakage, just an implicit close.
                text += "…";
                break;
            }
            if (text) {
                result.push(text);
                text = "";
            }
            result.push(emojiToSpan(data.segment, key));
            key++;
            emojiCount++;
        } else {
            text += data.segment;
        }
    }
    if (text) {
        result.push(text);
    }
    return result;
}

interface EventAnalysis {
    bodyHasEmoji: boolean;
    isHtmlMessage: boolean;
    strippedBody: string;
    safeBody?: string; // safe, sanitised HTML, preferred over `strippedBody` which is fully plaintext
    isFormattedBody: boolean;
}

export interface EventRenderOpts {
    highlightLink?: string;
    disableBigEmoji?: boolean;
    stripReplyFallback?: boolean;
    forComposerQuote?: boolean;
    /**
     * Should inline media be rendered?
     */
    mediaIsVisible?: boolean;
    linkify?: boolean;
}

function analyseEvent(content: IContent, highlights?: string[], opts: EventRenderOpts = {}): EventAnalysis {
    let sanitizeParams: HtmlSanitizeOptions = {
        ...sanitizeHtmlParams,
        transformTags: { ...sanitizeHtmlParams.transformTags },
    };
    if (opts.forComposerQuote) {
        sanitizeParams = {
            ...composerSanitizeHtmlParams,
            transformTags: { ...composerSanitizeHtmlParams.transformTags },
        };
    }

    if (opts.mediaIsVisible === false && sanitizeParams.transformTags?.["img"]) {
        // Prevent mutating the source of sanitizeParams.
        sanitizeParams = {
            ...sanitizeParams,
            transformTags: {
                ...sanitizeParams.transformTags,
                img: (tagName) => {
                    // Remove element
                    return { tagName, attribs: {} };
                },
            },
        };
    }

    if (opts.linkify) {
        // Prevent mutating the source of sanitizeParams.
        sanitizeParams = {
            ...sanitizeParams,
            additionalAllowedAttributes: {
                ...sanitizeParams.additionalAllowedAttributes,
                // We allow data-linkified because TextualBody uses it to passthrough links.
                a: [...(sanitizeParams.additionalAllowedAttributes?.a ?? []), `data-${LINKIFIED_DATA_ATTRIBUTE}`],
            },
        };
    }

    try {
        const isFormattedBody =
            content.format === "org.matrix.custom.html" && typeof content.formatted_body === "string";
        let bodyHasEmoji = false;
        let isHtmlMessage = false;

        let safeBody: string | undefined; // safe, sanitised HTML, preferred over `strippedBody` which is fully plaintext

        // sanitizeHtml can hang if an unclosed HTML tag is thrown at it
        // A search for `<foo` will make the browser crash an alternative would be to escape HTML special characters
        // but that would bring no additional benefit as the highlighter does not work with those special chars
        const safeHighlights = highlights
            ?.filter((highlight: string): boolean => !highlight.includes("<"))
            .map((highlight: string): string => sanitizeHtml(highlight, sanitizeParams));

        let formattedBody = typeof content.formatted_body === "string" ? content.formatted_body : null;
        const plainBody = typeof content.body === "string" ? content.body : "";

        if (opts.stripReplyFallback && formattedBody) formattedBody = stripHTMLReply(formattedBody);
        const strippedBody = opts.stripReplyFallback ? stripPlainReply(plainBody) : plainBody;
        bodyHasEmoji = mightContainEmoji(isFormattedBody ? formattedBody! : plainBody);

        const highlighter = safeHighlights?.length
            ? new HtmlHighlighter("mx_EventTile_searchHighlight", opts.highlightLink)
            : null;

        if (highlighter) {
            // XXX: We sanitize the HTML whilst also highlighting its text nodes, to avoid accidentally trying
            // to highlight HTML tags themselves. However, this does mean that we don't highlight textnodes which
            // are interrupted by HTML tags (not that we did before) - e.g. foo<span/>bar won't get highlighted
            // by an attempt to search for 'foobar'.  Then again, the search query probably wouldn't work either
            // XXX: hacky bodge to temporarily apply a textFilter to the sanitizeParams structure.
            sanitizeParams.textFilter = function (safeText) {
                return highlighter.applyHighlights(safeText, safeHighlights!).join("");
            };
        }

        if (isFormattedBody) {
            // sanitizeHtml/linkifyHtml both walk the HTML tree recursively - pathologically deep
            // formatted_body content (seen from a fediverse-bridged reply chain nested many levels
            // deep) can exhaust the call stack there. That's a genuine "too much recursion"/"Maximum
            // call stack size exceeded" throw, not a bug in this function's own logic, and it's
            // catchable like any other exception - fall back to the already-computed plain-text
            // strippedBody (below) for just this one message instead of crashing the whole view.
            try {
                let unsafeBody = formattedBody!;

                if (opts.linkify) {
                    unsafeBody = linkifyHtml(unsafeBody);
                }

                safeBody = sanitizeHtml(unsafeBody, sanitizeParams);

                const phtml = new DOMParser().parseFromString(safeBody, "text/html");
                const isPlainText = phtml.body.innerHTML === phtml.body.textContent;
                isHtmlMessage = !isPlainText;

                // KaTeX is loaded on demand; until it is, maths is left as the sender's fallback
                const katex = getKatex();
                if (isHtmlMessage && katex && SettingsStore.getValue("feature_latex_maths")) {
                    [...phtml.querySelectorAll<HTMLElement>("div[data-mx-maths], span[data-mx-maths]")].forEach((e) => {
                        e.outerHTML = katex.renderToString(decode(e.getAttribute("data-mx-maths")), {
                            throwOnError: false,
                            displayMode: e.tagName == "DIV",
                            output: "htmlAndMathml",
                        });
                    });
                    safeBody = phtml.body.innerHTML;
                }
            } catch (e) {
                logger.warn("Failed to render formatted_body, falling back to plain text", e);
                safeBody = undefined;
                isHtmlMessage = false;
            }
        } else if (opts.linkify) {
            // If we are linkifying plain text, pass the result through sanitizeHtml so that the highlighter configured in sanitizeParams.textFilter gets applied.
            safeBody = sanitizeHtml(linkifyHtml(escapeHtml(plainBody)), sanitizeParams);
        } else if (highlighter) {
            safeBody = highlighter.applyHighlights(escapeHtml(plainBody), safeHighlights!).join("");
        }

        return { bodyHasEmoji, isHtmlMessage, strippedBody, safeBody, isFormattedBody };
    } finally {
        delete sanitizeParams.textFilter;
    }
}

/**
 * Haven: true when a message is only custom emoji (MSC2545 `<img data-mx-emoticon>`), optionally
 * mixed with Unicode emoji, so it gets the same big-emoji treatment as a Unicode-only one. Read from
 * the raw formatted_body because sanitizing drops data-mx-emoticon, which would leave no way to tell
 * a custom emoji from any other inline image. DOMParser builds an inert document, so nothing loads.
 */
function isCustomEmojiOnly(content: IContent, opts: EventRenderOpts): boolean {
    if (content.format !== "org.matrix.custom.html" || typeof content.formatted_body !== "string") return false;
    let html = content.formatted_body;
    if (!html.includes("data-mx-emoticon") || html.length >= BIGEMOJI_REGEX_MAX_LENGTH) return false;
    if (opts.stripReplyFallback) html = stripHTMLReply(html);

    const body = new DOMParser().parseFromString(html, "text/html").body;
    const emotes = body.querySelectorAll("img[data-mx-emoticon]").length;
    // Any other element (a link, a pill, formatting, a regular image) means it isn't emoji only.
    if (emotes === 0 || body.querySelectorAll("*").length !== emotes) return false;

    const text = (body.textContent ?? "").replace(EMOJI_SEPARATOR_REGEX, "");
    return text === "" || getBigEmojiRegex().test(text);
}

interface BodyToNodeReturn {
    strippedBody: string;
    formattedBody?: string;
    emojiBodyElements: JSX.Element[] | undefined;
    className: string;
}

export function bodyToNode(content: IContent, highlights?: string[], opts: EventRenderOpts = {}): BodyToNodeReturn {
    const eventInfo = analyseEvent(content, highlights, opts);

    // Haven: everything below this point does its own regex/text-walking work on top of whatever
    // analyseEvent already produced (BIGEMOJI_REGEX matching, formatEmojis's own emoji-boundary
    // scan) - regex execution against a long or pathologically-shaped string can throw a genuine
    // "too much recursion"/"Maximum call stack size exceeded" error the same way deep HTML parsing
    // can (confirmed live: a specific backfilled fediverse post's body crashed the whole Feed here,
    // in BIGEMOJI_REGEX.exec, even with analyseEvent's own HTML-parsing try/catch already in place -
    // that first fix only covered the isFormattedBody branch, not this). Rather than guard every
    // individual regex call as each new pathological post surfaces one, wrap the whole thing: fall
    // back to the plain strippedBody analyseEvent already computed (no big-emoji styling, no
    // markdown/HTML class) for just this one message instead of crashing the whole view.
    try {
        let emojiBody = false;
        if (!opts.disableBigEmoji && eventInfo.bodyHasEmoji) {
            const contentBody = eventInfo.safeBody ?? eventInfo.strippedBody;
            let contentBodyTrimmed = contentBody !== undefined ? contentBody.trim() : "";

            // Remove zero width joiner, zero width spaces and other spaces in body
            // text. This ensures that emojis with spaces in between or that are made
            // up of multiple unicode characters are still counted as purely emoji
            // messages.
            contentBodyTrimmed = contentBodyTrimmed.replace(EMOJI_SEPARATOR_REGEX, "");

            // See BIGEMOJI_REGEX_MAX_LENGTH's own comment - skip the regex entirely past this
            // length rather than ever calling exec() on it.
            const match =
                contentBodyTrimmed.length < BIGEMOJI_REGEX_MAX_LENGTH ? getBigEmojiRegex().exec(contentBodyTrimmed) : null;
            emojiBody =
                match?.[0]?.length === contentBodyTrimmed.length &&
                // Prevent user pills expanding for users with only emoji in
                // their username. Permalinks (links in pills) can be any URL
                // now, so we just check for an HTTP-looking thing.
                (eventInfo.strippedBody === eventInfo.safeBody || // replies have the html fallbacks, account for that here
                    content.formatted_body === undefined ||
                    (!content.formatted_body.includes("http:") && !content.formatted_body.includes("https:")));
        }

        if (!opts.disableBigEmoji && !emojiBody) emojiBody = isCustomEmojiOnly(content, opts);

        const className = classNames({
            "mx_EventTile_body": true,
            "mx_EventTile_bigEmoji": emojiBody,
            "markdown-body": eventInfo.isHtmlMessage && !emojiBody,
            // Override the global `notranslate` class set by the top-level `matrixchat` div.
            "translate": true,
        });

        let formattedBody = eventInfo.safeBody;
        let emojiBodyElements: JSX.Element[] | undefined;

        if (eventInfo.bodyHasEmoji) {
            if (eventInfo.safeBody) {
                // This has to be done after the emojiBody check as to not break big emoji on replies
                formattedBody = formatEmojis(eventInfo.safeBody, true).join("");
            } else {
                emojiBodyElements = formatEmojis(eventInfo.strippedBody, false);
            }
        }

        return { strippedBody: eventInfo.strippedBody, formattedBody, emojiBodyElements, className };
    } catch (e) {
        logger.warn("Failed to process message body, falling back to plain text", e);
        return {
            strippedBody: eventInfo.strippedBody,
            formattedBody: undefined,
            emojiBodyElements: undefined,
            className: classNames({ mx_EventTile_body: true, translate: true }),
        };
    }
}

/**
 * Turn a matrix event body into html
 *
 * content: 'content' of the MatrixEvent
 *
 * highlights: optional list of words to highlight, ordered by longest word first
 *
 * opts.highlightLink: optional href to add to highlighted words
 * opts.disableBigEmoji: optional argument to disable the big emoji class.
 * opts.stripReplyFallback: optional argument specifying the event is a reply and so fallback needs removing
 * opts.forComposerQuote: optional param to lessen the url rewriting done by sanitization, for quoting into composer
 * opts.ref: React ref to attach to any React components returned (not compatible with opts.returnString)
 */
export function bodyToHtml(content: IContent, highlights?: string[], opts: EventRenderOpts = {}): string {
    const eventInfo = analyseEvent(content, highlights, opts);

    let formattedBody = eventInfo.safeBody;
    if (eventInfo.bodyHasEmoji && formattedBody) {
        // This has to be done after the emojiBody check above as to not break big emoji on replies
        formattedBody = formatEmojis(eventInfo.safeBody, true).join("");
    }

    return formattedBody ?? eventInfo.strippedBody;
}

/**
 * Turn a room topic into html
 * @param topic plain text topic
 * @param htmlTopic optional html topic
 * @param ref React ref to attach to any React components returned
 * @param allowExtendedHtml whether to allow extended HTML tags such as headings and lists
 * @returns The HTML-ified node.
 */
export function topicToHtml(
    topic?: string,
    htmlTopic?: string,
    ref?: LegacyRef<HTMLSpanElement>,
    allowExtendedHtml = false,
): ReactNode {
    let isFormattedTopic = !!htmlTopic;
    let topicHasEmoji = false;
    let safeTopic = "";

    try {
        topicHasEmoji = mightContainEmoji(isFormattedTopic ? htmlTopic! : topic);

        if (isFormattedTopic) {
            safeTopic = sanitizeHtml(htmlTopic, allowExtendedHtml ? sanitizeHtmlParams : topicSanitizeHtmlParams);
            if (topicHasEmoji) {
                safeTopic = formatEmojis(safeTopic, true).join("");
            }
        }
    } catch {
        isFormattedTopic = false; // Fall back to plain-text topic
    }

    let emojiBodyElements: JSX.Element[] | undefined;
    if (!isFormattedTopic && topicHasEmoji) {
        emojiBodyElements = formatEmojis(topic, false);
    }

    if (isFormattedTopic) {
        if (!safeTopic) return null;
        return <span ref={ref} dangerouslySetInnerHTML={{ __html: safeTopic }} dir="auto" />;
    }

    if (!emojiBodyElements && !topic) return null;
    return (
        <span ref={ref} dir="auto">
            {emojiBodyElements || topic}
        </span>
    );
}

/**
 * Returns if a node is a block element or not.
 * Only takes html nodes into account that are allowed in matrix messages.
 *
 * @param {Node} node
 * @returns {bool}
 */
export function checkBlockNode(node: Node): boolean {
    switch (node.nodeName) {
        case "H1":
        case "H2":
        case "H3":
        case "H4":
        case "H5":
        case "H6":
        case "PRE":
        case "BLOCKQUOTE":
        case "P":
        case "UL":
        case "OL":
        case "LI":
        case "HR":
        case "TABLE":
        case "THEAD":
        case "TBODY":
        case "TR":
        case "TH":
        case "TD":
            return true;
        case "DIV":
            // don't treat math nodes as block nodes for deserializing
            return !(node as HTMLElement).hasAttribute("data-mx-maths");
        default:
            return false;
    }
}
