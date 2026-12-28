// Matrix reactions combined with the ones a bridge counted on the post's own network.
import { describe, expect, it } from "vitest";
import { type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { type PostCounts } from "./postCounts";
import { getPillTallies, getReactionTallies } from "./reactionTallies";

const ME = "@me:example.org";
const IMAGE = "mxc://example.org/mine";
const COPY = "mxc://example.org/bridges-copy";
const SENT_AT = 1000;

const reaction = (sender: string, shortcode?: string, ts = 1): MatrixEvent =>
    ({
        getSender: () => sender,
        getTs: () => ts,
        isRedacted: () => false,
        getContent: () => (shortcode ? { "com.beeper.reaction.shortcode": shortcode } : {}),
    }) as unknown as MatrixEvent;

const counts = (fields: Partial<PostCounts>): PostCounts => ({
    sentAt: SENT_AT,
    matrixExcluded: new Set(["likes", "reposts", "reactions"]),
    ...fields,
});

const summary = (...args: Parameters<typeof getReactionTallies>): unknown[] =>
    getReactionTallies(...args).map(({ content, count, tallied }) => [content, count, tallied]);

describe("getReactionTallies", () => {
    const mine = { content: IMAGE, events: [reaction(ME, ":bsob:")] };

    it("doesn't count your own custom emoji again when the bridge reports it under its server's name", () => {
        const reactions = [{ key: ":bsob@example.org:", count: 1, mxc: COPY }];
        expect(summary([mine], counts({ reactions }))).toEqual([[IMAGE, 1, 0]]);
        // Two more people there used it.
        expect(summary([mine], counts({ reactions: [{ ...reactions[0], count: 3 }] }))).toEqual([[IMAGE, 3, 2]]);
        // Yours came after the count, so it can't be in it.
        const newer = { content: IMAGE, events: [reaction(ME, ":bsob:", SENT_AT + 1)] };
        expect(summary([newer], counts({ reactions }))).toEqual([[IMAGE, 2, 1]]);
    });

    it("combines the same custom emoji into one, adding what the bridge has already netted", () => {
        const reactions = [{ key: ":bsob:", count: 2, mxc: COPY }];
        expect(summary([mine], counts({ reactions }))).toEqual([[IMAGE, 3, 2]]);
        expect(summary([mine], counts({ reactions: [{ key: ":other:", count: 2, mxc: COPY }] }))).toEqual([
            [IMAGE, 1, 0],
            [COPY, 2, 2],
        ]);
    });

    it("keeps one only the bridge has counted, with its name", () => {
        const [tally] = getReactionTallies([], counts({ reactions: [{ key: ":bsob@a.b:", count: 2, mxc: COPY }] }));
        expect(tally).toEqual({ content: COPY, events: [], count: 2, tallied: 2, shortcode: ":bsob:" });
    });

    it("names a custom emoji the bridge counted, even when Matrix's reactions to it don't", () => {
        const unnamed = { content: COPY, events: [reaction(ME)] };
        const [tally] = getReactionTallies([unnamed], counts({ reactions: [{ key: ":3:", count: 2, mxc: COPY }] }));
        expect(tally.shortcode).toBe(":3:");
    });

    it("includes likes and reposts only when asked to", () => {
        const groups = [{ content: "👍🏽", events: [reaction(ME)] }];
        const fields = counts({ likes: 2, reposts: 1, reactions: [{ key: "👍", count: 0 }] });
        expect(summary(groups, fields)).toEqual([["👍🏽", 1, 0]]);
        expect(summary(groups, fields, { withLikes: true })).toEqual([
            ["👍🏽", 3, 2],
            ["🔁", 1, 1],
        ]);
    });

    it("takes the larger number when the bridge doesn't leave Matrix's out", () => {
        const groups = [{ content: "🔥", events: [reaction(ME), reaction("@you:example.org")] }];
        const fields = counts({ reactions: [{ key: "🔥", count: 5 }], matrixExcluded: new Set() });
        expect(summary(groups, fields)).toEqual([["🔥", 5, 3]]);
    });

    it("counts each person once, and only Matrix's reactions without a bridge", () => {
        expect(summary([{ content: "🔥", events: [reaction(ME), reaction(ME)] }], undefined)).toEqual([["🔥", 1, 0]]);
    });
});

describe("getPillTallies", () => {
    const pills = (...args: Parameters<typeof getPillTallies>): unknown[] =>
        getPillTallies(...args).map(({ content, count, tallied }) => [content, count, tallied]);

    it("adds the likes the bridge counted to a 👍 pill, as the Reactions dialog does", () => {
        const groups = [{ content: "👍", events: [reaction(ME)] }];
        expect(pills(groups, counts({ likes: 12 }))).toEqual([["👍", 13, 12]]);
    });

    it("gives likes and reposts only the bridge counted no pill, but other reactions one", () => {
        const fields = counts({ likes: 12, reposts: 4, reactions: [{ key: "😆", count: 8 }] });
        expect(pills([], fields)).toEqual([["😆", 8, 8]]);
    });

    it("gives likes and reposts only the bridge counted pills too with allLikes", () => {
        const fields = counts({ likes: 3600, reposts: 4 });
        const tallies = getPillTallies([], fields, { allLikes: true });
        expect(tallies.map(({ content, count, tallied }) => [content, count, tallied])).toEqual([
            ["👍", 3600, 3600],
            ["🔁", 4, 4],
        ]);
    });
});
