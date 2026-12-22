/*
 * Social Overlay - postCounts tests
 */

// @vitest-environment happy-dom
// test-utils transitively imports code that calls window.btoa at module load time - see
// social-actions.test.ts's own identical directive.

import { describe, it, expect, vi, beforeEach } from "vitest";
import {
    EventTimeline,
    EventType,
    type MatrixClient,
    type MatrixEvent,
    RelationType,
    Room,
} from "matrix-js-sdk/src/matrix";
import { createTestClient, mkEvent } from "test-utils";

import {
    POST_COUNTS_EVENT_TYPE,
    POST_COUNTS_SENDERS_EVENT_TYPE,
    baseEmoji,
    combinedCount,
    countNewerThan,
    ensurePostCountsLoaded,
    getPostCounts,
    parsePostCounts,
} from "./postCounts";

const ROOM_ID = "!room:example.org";
const BOT = "@bluesky:example.org";
let counter = 0;

function mkPost(ts = 1000): MatrixEvent {
    return mkEvent({
        event: true,
        type: EventType.RoomMessage,
        room: ROOM_ID,
        user: "@poster:example.org",
        content: { body: "a post" },
        id: `$post-${++counter}`,
        ts,
    });
}

function mkCounts(post: MatrixEvent, sender: string, content: Record<string, unknown>, ts = 2000): MatrixEvent {
    return mkEvent({
        event: true,
        type: POST_COUNTS_EVENT_TYPE,
        room: ROOM_ID,
        user: sender,
        content: { ...content, "m.relates_to": { rel_type: RelationType.Reference, event_id: post.getId()! } },
        id: `$counts-${++counter}`,
        ts,
    });
}

function mkBridgeState(bot: string): MatrixEvent {
    return mkEvent({
        event: true,
        type: "m.bridge",
        room: ROOM_ID,
        user: bot,
        skey: `bridge-${++counter}`,
        content: { bridgebot: bot },
    });
}

describe("postCounts", () => {
    let client: MatrixClient;
    let room: Room;

    beforeEach(() => {
        client = createTestClient();
        room = new Room(ROOM_ID, client, "@me:example.org");
        room.getLiveTimeline()
            .getState(EventTimeline.FORWARDS)!
            .setStateEvents([mkBridgeState(BOT)]);
    });

    async function aggregate(...events: MatrixEvent[]): Promise<void> {
        for (const ev of events) room.relations.aggregateChildEvent(ev, room.getUnfilteredTimelineSet());
    }

    it("reads the newest counts event from the bridge bot", async () => {
        const post = mkPost();
        await aggregate(mkCounts(post, BOT, { likes: 3 }, 2000), mkCounts(post, BOT, { likes: 7, quotes: 2 }, 3000));
        expect(getPostCounts(room, post.getId()!)).toMatchObject({ likes: 7, quotes: 2 });
    });

    it("ignores counts events from anyone but the bridge bot", async () => {
        const post = mkPost();
        await aggregate(
            mkCounts(post, BOT, { likes: 3 }, 2000),
            mkCounts(post, "@forger:example.org", { likes: 999 }, 3000),
        );
        expect(getPostCounts(room, post.getId()!)?.likes).toBe(3);
    });

    it("goes by the senders the room names, rather than its bridge bots", async () => {
        const named = "@fediverse:example.org";
        const setSenders = (senders: unknown): void =>
            room
                .getLiveTimeline()
                .getState(EventTimeline.FORWARDS)!
                .setStateEvents([
                    mkEvent({
                        event: true,
                        type: POST_COUNTS_SENDERS_EVENT_TYPE,
                        room: ROOM_ID,
                        user: named,
                        skey: "",
                        content: { senders },
                    }),
                ]);
        const post = mkPost();
        await aggregate(mkCounts(post, named, { likes: 5 }, 2000), mkCounts(post, BOT, { likes: 3 }, 3000));
        expect(getPostCounts(room, post.getId()!)?.likes).toBe(3);
        setSenders([named, 7, null]);
        expect(getPostCounts(room, post.getId()!)).toMatchObject({ likes: 5, sender: named });
        setSenders([]);
        expect(getPostCounts(room, post.getId()!)).toBeUndefined();
        // Not a list: as if it weren't there.
        setSenders("@fediverse:example.org");
        expect(getPostCounts(room, post.getId()!)?.likes).toBe(3);
    });

    it("reads nothing in a room without a bridge", async () => {
        const plain = new Room("!plain:example.org", client, "@me:example.org");
        const post = mkPost();
        plain.relations.aggregateChildEvent(mkCounts(post, BOT, { likes: 3 }), plain.getUnfilteredTimelineSet());
        expect(getPostCounts(plain, post.getId()!)).toBeUndefined();
    });

    it("leaves out malformed fields and keeps absent ones unknown", () => {
        const counts = parsePostCounts(
            mkCounts(mkPost(), BOT, {
                likes: 4,
                reposts: "lots",
                reactions: [{ key: "🔥", count: 2 }, { key: ":blob:", count: 1, mxc: "mxc://s/blob" }, { count: 5 }],
                matrix_excluded: ["likes", 3],
            }),
        );
        expect(counts.likes).toBe(4);
        expect(counts.reposts).toBeUndefined();
        expect(counts.replies).toBeUndefined();
        expect(counts.reactions).toEqual([
            { key: "🔥", count: 2, mxc: undefined },
            { key: ":blob:", count: 1, mxc: "mxc://s/blob" },
        ]);
        expect([...counts.matrixExcluded]).toEqual(["likes"]);
    });

    it("adds the counts only when the bridge excluded the Matrix side, otherwise takes the larger", () => {
        const counts = parsePostCounts(mkCounts(mkPost(), BOT, { likes: 10, reposts: 4, matrix_excluded: ["likes"] }));
        expect(combinedCount("likes", 3, counts.likes, counts)).toBe(13);
        expect(combinedCount("reposts", 6, counts.reposts, counts)).toBe(6);
        expect(combinedCount("reposts", 2, counts.reposts, counts)).toBe(4);
        expect(combinedCount("replies", 2, counts.replies, counts)).toBe(2);
        expect(combinedCount("likes", 3, undefined, undefined)).toBe(3);
    });

    it("adds Matrix reactions sent after the counts on top of the network's number", () => {
        const countsEvent = mkCounts(mkPost(), BOT, { likes: 100, reposts: 4, matrix_excluded: ["reposts"] });
        const counts = parsePostCounts(countsEvent);
        const at = countsEvent.getTs();
        const reaction = (ts: number): MatrixEvent => {
            const ev = mkEvent({ event: true, type: EventType.Reaction, user: "@me:example.org", content: {} });
            ev.event.origin_server_ts = ts;
            return ev;
        };
        const newer = countNewerThan([reaction(at - 1), reaction(at + 1)], counts);
        expect(newer).toBe(1);
        expect(combinedCount("likes", 2, counts.likes, counts, newer)).toBe(101);
        // Already added to the network's number when the bridge leaves the Matrix side out.
        expect(combinedCount("reposts", 2, counts.reposts, counts, newer)).toBe(6);
        expect(countNewerThan([reaction(at + 1)], undefined)).toBe(0);
        // Each person once, and only the people asked about.
        expect(countNewerThan([reaction(at + 1), reaction(at + 2)], counts)).toBe(1);
        expect(countNewerThan([reaction(at + 1)], counts, new Set(["@other:example.org"]))).toBe(0);
    });

    it("treats every skin tone of a thumbs up as a like", () => {
        expect(baseEmoji("👍🏽")).toBe("👍");
        expect(baseEmoji("👍️")).toBe("👍");
        expect(baseEmoji("🔥")).toBe("🔥");
    });

    describe("ensurePostCountsLoaded", () => {
        it("fetches the newest counts once for a post outside the synced timeline", async () => {
            const post = mkPost(1000);
            room.getLiveTimeline().setPaginationToken("b", EventTimeline.BACKWARDS);
            const newer = mkPost(5000);
            room.getLiveTimeline().addEvent(newer, { toStartOfTimeline: false, addToState: false });
            client.relations = vi.fn().mockResolvedValue({ events: [mkCounts(post, BOT, { likes: 9 })] });

            await ensurePostCountsLoaded(client, room, post);
            await ensurePostCountsLoaded(client, room, post);

            expect(client.relations).toHaveBeenCalledTimes(1);
            expect(client.relations).toHaveBeenCalledWith(
                ROOM_ID,
                post.getId(),
                RelationType.Reference,
                POST_COUNTS_EVENT_TYPE,
                expect.objectContaining({ limit: 1 }),
            );
            expect(getPostCounts(room, post.getId()!)?.likes).toBe(9);
        });

        it("makes no request when the synced timeline already reaches the post", async () => {
            const post = mkPost(1000);
            client.relations = vi.fn();
            await ensurePostCountsLoaded(client, room, post);
            expect(client.relations).not.toHaveBeenCalled();
        });

        it("makes no request in a room without a bridge", async () => {
            const plain = new Room("!plain2:example.org", client, "@me:example.org");
            plain.getLiveTimeline().setPaginationToken("b", EventTimeline.BACKWARDS);
            client.relations = vi.fn();
            await ensurePostCountsLoaded(client, plain, mkPost());
            expect(client.relations).not.toHaveBeenCalled();
        });
    });
});

describe("useMatrixReposters", () => {
    it("counts each person once across 🔁 reactions and repost records, leaving out quoters", async () => {
        const { renderHook } = await import("test-utils-rtl");
        const { useMatrixReposters } = await import("./postCounts");
        const client = createTestClient();
        const room = new Room("!profile:example.org", client, "@me:example.org");
        client.getRooms = () => [room];
        const record = (
            sender: string,
            body = "https://matrix.to/#/!room:example.org/$orig",
            profileId?: string,
        ): MatrixEvent =>
            mkEvent({
                event: true,
                type: EventType.RoomMessage,
                room: room.roomId,
                user: sender,
                content: {
                    body,
                    "msgtype": "m.text",
                    ...(profileId ? { "com.beeper.per_message_profile": { id: profileId } } : {}),
                    "org.matrix.msc4501.social.relates_to": {
                        rel_type: "org.matrix.msc4501.social.repost",
                        event_id: "$orig",
                        room_id: ROOM_ID,
                    },
                },
                id: `$record-${++counter}`,
            });
        room.getLiveTimeline().addEvent(record("@a:example.org"), { toStartOfTimeline: false, addToState: false });
        room.getLiveTimeline().addEvent(record("@b:example.org"), { toStartOfTimeline: false, addToState: false });
        // One person's repost sent out to two networks, back from each bridge's bot as them; and a
        // bot's record naming someone by an ID that isn't a user ID, which counts as the bot.
        const link = "https://matrix.to/#/!room:example.org/$orig";
        for (const bot of ["@fediverse:example.org", "@nostr:example.org"]) {
            room.getLiveTimeline().addEvent(record(bot, link, "@a:example.org"), {
                toStartOfTimeline: false,
                addToState: false,
            });
        }
        room.getLiveTimeline().addEvent(record("@bluesky:example.org", link, "did:plc:abc"), {
            toStartOfTimeline: false,
            addToState: false,
        });
        // A quote post, which the networks count under quotes instead.
        room.getLiveTimeline().addEvent(record("@q:example.org", "my take"), {
            toStartOfTimeline: false,
            addToState: false,
        });
        const reaction = mkEvent({
            event: true,
            type: EventType.Reaction,
            room: ROOM_ID,
            user: "@a:example.org",
            content: { "m.relates_to": { rel_type: RelationType.Annotation, event_id: "$orig", key: "🔁" } },
        });
        const quoterReaction = mkEvent({
            event: true,
            type: EventType.Reaction,
            room: ROOM_ID,
            user: "@q:example.org",
            content: { "m.relates_to": { rel_type: RelationType.Annotation, event_id: "$orig", key: "🔁" } },
        });
        const other = mkEvent({
            event: true,
            type: EventType.Reaction,
            room: ROOM_ID,
            user: "@c:example.org",
            content: { "m.relates_to": { rel_type: RelationType.Annotation, event_id: "$orig", key: "🔁" } },
        });

        const { result } = renderHook(() => useMatrixReposters(client, "$orig", [reaction, quoterReaction, other]));

        expect([...result.current].sort()).toEqual([
            "@a:example.org",
            "@b:example.org",
            "@bluesky:example.org",
            "@c:example.org",
        ]);
    });
});
