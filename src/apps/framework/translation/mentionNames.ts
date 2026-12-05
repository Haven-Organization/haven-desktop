/*
 * Haven - message translation: a message's mentions as names, for sending to a translation site.
 * A Matrix ID such as "@claude:glowers.club" looks like a web address to the site, which then
 * mangles the whole sentence ("followers.club"); a plain name reads as one.
 *
 * Each name is set apart with Unicode's isolate marks (U+2068 ... U+2069), so working out the
 * message's language leaves names out (textForDetection): a name isn't in the message's language,
 * and can tip a short message into another one ("paeko: you're blue pilled cel" read as French).
 * The marks are taken out again before the text goes to the site (translationLink).
 */

import { type Room } from "matrix-js-sdk/src/matrix";

import { parsePermalink } from "../../../../element-web/apps/web/src/utils/permalinks/Permalinks";

/** A user ID (@localpart:server, with an optional port). */
const USER_ID = /@([a-z0-9._=\-/+]+):[a-z0-9.-]+(?::\d+)?/gi;

const NAME_START = "\u2068";
const NAME_END = "\u2069";
const markName = (name: string): string => `${NAME_START}${name}${NAME_END}`;

/** The names a message's mention pills show, from its HTML. */
export function pillNames(formattedBody: string | undefined): string[] {
    if (!formattedBody || typeof DOMParser === "undefined") return [];
    const doc = new DOMParser().parseFromString(formattedBody, "text/html");
    const names = new Set<string>();
    for (const link of doc.querySelectorAll("a[href]")) {
        const name = link.textContent?.trim();
        if (name && parsePermalink(link.getAttribute("href")!)?.userId) names.add(name);
    }
    return [...names];
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `text` with each user ID replaced by that user's display name in `room` (what the mention's pill
 * shows), or by the ID's localpart when the room doesn't have them. Those names, and the names of
 * the mention pills in `formattedBody` (the message's HTML), are marked as names.
 */
export function mentionsAsNames(text: string, room: Room | null | undefined, formattedBody?: string): string {
    const withNames = text.replace(USER_ID, (userId: string, localpart: string) => {
        const name = room?.getMember(userId)?.rawDisplayName;
        return markName(name && name !== userId ? name : localpart);
    });
    const names = pillNames(formattedBody);
    if (!names.length) return withNames;
    // Longest first, so "Ann Lee" is marked whole before "Ann" is looked for.
    const pattern = new RegExp(
        `(?<![\\p{L}\\p{N}])(?:${names
            .sort((a, b) => b.length - a.length)
            .map(escapeRegExp)
            .join("|")})(?![\\p{L}\\p{N}])`,
        "gu",
    );
    // Only outside names already marked.
    return withNames
        .split(/(\u2068[^\u2069]*\u2069)/)
        .map((part, i) => (i % 2 ? part : part.replace(pattern, markName)))
        .join("");
}
