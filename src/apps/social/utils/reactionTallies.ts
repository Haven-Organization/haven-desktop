/*
 * Social Overlay - reactionTallies
 *
 * A post's reactions on Matrix together with the ones its bridge counted on the source network
 * (postCounts.ts), one entry per reaction, for its pills and the Reactions dialog.
 */

import { uniqBy } from "lodash";
import { type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { baseEmoji, countNewerThan, type PostCounts } from "./postCounts";

export interface ReactionTally {
    /** The reaction's key: an emoji, text, or a custom emoji's mxc. */
    content: string;
    /** The Matrix reactions, one per person. */
    events: MatrixEvent[];
    /** Everyone: the Matrix reactions and `tallied`. */
    count: number;
    /** How many more the bridge counted than Matrix shows. */
    tallied: number;
    /** A custom emoji's ":shortcode:", as the bridge named it when it counted some. */
    shortcode?: string;
}

interface External {
    key: string;
    count: number;
    mxc?: string;
    field: "likes" | "reposts" | "reactions";
}

/** The name in ":name:", or in ":name@server:" as some servers call another server's emoji. */
function emojiName(key: unknown): string | undefined {
    return typeof key === "string" ? /^:([^:@\s]+)(?:@[^:\s]+)?:$/.exec(key)?.[1] : undefined;
}

/** The name of a custom emoji reaction, as whoever sent it called it. */
function tallyName(tally: ReactionTally): string | undefined {
    if (tally.shortcode) return emojiName(tally.shortcode);
    if (!tally.content.startsWith("mxc://")) return undefined;
    for (const event of tally.events) {
        const { shortcode, "com.beeper.reaction.shortcode": beeper } = event.getContent();
        const name = [shortcode, beeper].find((s): s is string => typeof s === "string" && !!s);
        if (name) return name.replace(/^:|:$/g, "");
    }
    return undefined;
}

/**
 * Whether it's the same reaction. The bridge keeps its own copy of a custom emoji's image, so those
 * go by name as well.
 */
function isSame(tally: ReactionTally, ext: External): boolean {
    if (ext.field !== "reactions") return baseEmoji(tally.content) === ext.key;
    if (tally.content === ext.key || (!!ext.mxc && tally.content === ext.mxc)) return true;
    const name = emojiName(ext.key);
    return !!name && name === tallyName(tally);
}

/**
 * Whether the bridge's number leaves out the reactions Matrix shows. For a custom emoji named with
 * its server it doesn't, whatever the event says: the bridge didn't recognize it as one of those.
 */
function isExcluded(ext: External, counts: PostCounts): boolean {
    if (ext.field === "reactions" && emojiName(ext.key) && ext.key.includes("@")) return false;
    return counts.matrixExcluded.has(ext.field);
}

/**
 * The reactions in `groups`, with what the bridge counted added. Likes and reposts, which it counts
 * apart, are left out unless `withLikes` (they have buttons of their own under a post).
 */
export function getReactionTallies(
    groups: readonly { content: string; events: readonly MatrixEvent[] }[],
    counts: PostCounts | undefined,
    { withLikes = false }: { withLikes?: boolean } = {},
): ReactionTally[] {
    const tallies: ReactionTally[] = groups.map(({ content, events }) => {
        const people = uniqBy(events, (event) => event.getSender());
        return { content, events: people, count: people.length, tallied: 0 };
    });
    if (!counts) return tallies;

    const externals: External[] = (counts.reactions ?? []).map((ext) => ({ ...ext, field: "reactions" }));
    if (withLikes) {
        externals.push({ key: "👍", count: counts.likes ?? 0, field: "likes" });
        externals.push({ key: "🔁", count: counts.reposts ?? 0, field: "reposts" });
    }
    for (const ext of externals) {
        if (!ext.count) continue;
        if (!withLikes && ["👍", "🔁"].includes(baseEmoji(ext.key))) continue;
        const same = tallies.filter((tally) => isSame(tally, ext));
        let more = ext.count;
        if (!isExcluded(ext, counts)) {
            // It may have counted every Matrix reaction there was by then.
            const events = same.flatMap((tally) => tally.events);
            const people = new Set(events.map((event) => event.getSender())).size;
            more = Math.max(0, more - (people - countNewerThan(events, counts)));
        }
        const shortcode = emojiName(ext.key) && `:${emojiName(ext.key)}:`;
        let [tally] = same;
        if (!tally) {
            tally = { content: ext.mxc ?? ext.key, events: [], count: 0, tallied: 0, shortcode };
            tallies.push(tally);
        } else if (shortcode && !tally.shortcode && tally.content.startsWith("mxc://")) {
            // Sent along when the pill is clicked, in case none of the Matrix reactions names it.
            tally.shortcode = shortcode;
        }
        tally.count += more;
        tally.tallied += more;
    }
    return tallies;
}

/**
 * The reactions for a post's pills: as the Reactions dialog counts them, with the likes and reposts
 * the bridge counted added to a 👍 or 🔁 pill someone's reaction on Matrix has made. Those it only
 * counted get no pill of their own, as the post's Like and Repost buttons show them, unless
 * `allLikes` (developer mode, where the pills show everything reported).
 */
export function getPillTallies(
    groups: readonly { content: string; events: readonly MatrixEvent[] }[],
    counts: PostCounts | undefined,
    { allLikes = false }: { allLikes?: boolean } = {},
): ReactionTally[] {
    const tallies = getReactionTallies(groups, counts, { withLikes: true });
    if (allLikes) return tallies;
    return tallies.filter((tally) => tally.events.length > 0 || !["👍", "🔁"].includes(baseEmoji(tally.content)));
}
