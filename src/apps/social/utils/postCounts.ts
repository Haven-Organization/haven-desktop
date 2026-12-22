/*
 * Social Overlay - postCounts
 *
 * Reads the like/repost/reply/quote/reaction counts a bridge reports for a mirrored post from its
 * source network, and folds them into the totals Social shows on that post.
 *
 * The bridge bot sends them as a hidden `software.haven.post_counts` event, an m.reference to the
 * post, and sends a fresh one whenever the numbers change. Any room member could send one, so only
 * those from the senders the room names count (its `software.haven.post_counts.senders` state, which
 * each bridge adds its bot to), or anyone could forge a post's numbers. In a room without that
 * state, they're its bridge bots (the `bridgebot` of its m.bridge / uk.half-shot.bridge state).
 *
 * They're ordinary timeline events, so the room's relations index already holds every one Social
 * has synced or paginated past. A counts event is always newer than its post, so once the live
 * timeline reaches back to a post, its counts (if any exist) are already known. Only a post shown
 * outside that range (a permalink, a post opened from a notification, an old thread reply) needs
 * one request for its newest counts event, made once per post per session.
 */

import EventEmitter from "events";
import { useEffect, useReducer, useSyncExternalStore } from "react";
import {
    Direction,
    EventTimeline,
    type MatrixClient,
    type MatrixEvent,
    RelationType,
    type Room,
    RoomEvent,
} from "matrix-js-sdk/src/matrix";

import { getPerMessageProfile } from "../../../../element-web/apps/web/src/utils/PerMessageProfile";
import { isPureRepostOf } from "./nestedRepost";
import { MSC4501_RELATES_TO_KEY, MSC4501_REL_TYPE_REPOST } from "./room-classifier";

export const POST_COUNTS_EVENT_TYPE = "software.haven.post_counts";

/** Room state: { senders: [user ID, ...] }, whose counts events to go by. */
export const POST_COUNTS_SENDERS_EVENT_TYPE = "software.haven.post_counts.senders";

/** The fields a counts event can carry that have a single number. */
export type PostCountField = "likes" | "reposts" | "replies" | "quotes";

export interface ExternalReaction {
    /** An emoji, or ":shortcode:" for a custom one. */
    key: string;
    count: number;
    /** The image of a custom emoji, when the network has one. */
    mxc?: string;
}

export interface PostCounts {
    likes?: number;
    reposts?: number;
    replies?: number;
    quotes?: number;
    reactions?: ExternalReaction[];
    /** Where the numbers came from. "relays" (Nostr) means a sample of relays, not a full total. */
    source?: string;
    fetchedAt?: number;
    /** Who sent them: the bridge bot. */
    sender?: string;
    /** When the counts event was sent. Matrix activity after it can't be in its numbers yet. */
    sentAt: number;
    /** Fields whose external number already leaves out everything the Matrix side shows. */
    matrixExcluded: Set<string>;
}

const BRIDGE_STATE_TYPES = ["m.bridge", "uk.half-shot.bridge"];

/** Whose counts events to go by in `room`. Empty for a room no bridge manages. */
export function countSenders(room: Room): Set<string> {
    const bots = new Set<string>();
    const state = room.getLiveTimeline().getState(EventTimeline.FORWARDS);
    const named = state?.getStateEvents(POST_COUNTS_SENDERS_EVENT_TYPE, "")?.getContent()?.senders;
    if (Array.isArray(named)) return new Set(named.filter((s): s is string => typeof s === "string" && !!s));
    for (const type of BRIDGE_STATE_TYPES) {
        for (const ev of state?.getStateEvents(type) ?? []) {
            const bot = ev.getContent()?.bridgebot;
            if (typeof bot === "string" && bot) bots.add(bot);
        }
    }
    return bots;
}

function count(value: unknown): number | undefined {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function parseReactions(value: unknown): ExternalReaction[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const reactions: ExternalReaction[] = [];
    for (const item of value) {
        const n = count(item?.count);
        if (typeof item?.key !== "string" || !item.key || n === undefined) continue;
        const mxc = typeof item.mxc === "string" && item.mxc.startsWith("mxc://") ? item.mxc : undefined;
        reactions.push({ key: item.key, count: n, mxc });
    }
    return reactions;
}

/** The counts carried by one counts event. Malformed fields are left out, as if not reported. */
export function parsePostCounts(event: MatrixEvent): PostCounts {
    const content = event.getContent();
    const excluded = Array.isArray(content.matrix_excluded)
        ? content.matrix_excluded.filter((f: unknown): f is string => typeof f === "string")
        : [];
    return {
        likes: count(content.likes),
        reposts: count(content.reposts),
        replies: count(content.replies),
        quotes: count(content.quotes),
        reactions: parseReactions(content.reactions),
        source: typeof content.source === "string" ? content.source : undefined,
        fetchedAt: count(content.fetched_at),
        sender: event.getSender(),
        sentAt: event.getTs(),
        matrixExcluded: new Set(excluded),
    };
}

/** The newest counts event a sender the room goes by (countSenders) sent for `eventId`, if Social has seen one. */
export function getPostCountsEvent(room: Room, eventId: string): MatrixEvent | undefined {
    const bots = countSenders(room);
    if (!bots.size) return undefined;
    const relations = room.relations.getChildEventsForEvent(eventId, RelationType.Reference, POST_COUNTS_EVENT_TYPE);
    let newest: MatrixEvent | undefined;
    for (const ev of relations?.getRelations() ?? []) {
        if (ev.isRedacted() || !bots.has(ev.getSender() ?? "")) continue;
        if (!newest || ev.getTs() > newest.getTs()) newest = ev;
    }
    return newest;
}

/** The counts for `eventId`, if its room's bridge has reported any. */
export function getPostCounts(room: Room, eventId: string): PostCounts | undefined {
    const ev = getPostCountsEvent(room, eventId);
    return ev ? parsePostCounts(ev) : undefined;
}

/**
 * The total to show for `field`: the Matrix side's own count combined with the network's. When the
 * bridge says its number already leaves out what Matrix shows, they're added; otherwise the two
 * overlap by an unknown amount, so the larger one is shown. `newerMatrixCount` is how many of the
 * Matrix side's were sent after the counts were, which the network's number can't include yet, so
 * they're added to it (a like shows straight away rather than when the next counts arrive).
 */
export function combinedCount(
    field: PostCountField | "reactions",
    matrixCount: number,
    external: number | undefined,
    counts: PostCounts | undefined,
    newerMatrixCount = 0,
): number {
    if (external === undefined || !counts) return matrixCount;
    if (counts.matrixExcluded.has(field)) return matrixCount + external;
    return Math.max(matrixCount, external + newerMatrixCount);
}

/**
 * How many people sent one of `events` after `counts` (local echoes included, as they're newer),
 * each person once. With `only`, just the people in it.
 */
export function countNewerThan(
    events: readonly MatrixEvent[],
    counts: PostCounts | undefined,
    only?: ReadonlySet<string>,
): number {
    if (!counts) return 0;
    const senders = new Set<string>();
    for (const ev of events) {
        const sender = ev.getSender();
        if (!sender || ev.isRedacted() || ev.getTs() <= counts.sentAt) continue;
        if (!only || only.has(sender)) senders.add(sender);
    }
    return senders.size;
}

/** A reaction key without its variation selector and skin tone, so every 👍 counts as a like. */
export function baseEmoji(key: string): string {
    return key.replace(/\u{FE0F}|[\u{1F3FB}-\u{1F3FF}]/gu, "");
}

/**
 * Whether the room's live timeline already reaches back to `event`. If it does, every counts
 * event for it has been seen too, since a counts event is always sent after its post.
 */
function liveTimelineCovers(room: Room, event: MatrixEvent): boolean {
    const live = room.getLiveTimeline();
    const oldest = live.getEvents()[0];
    if (!live.getPaginationToken(EventTimeline.BACKWARDS)) return true;
    return !!oldest && oldest.getTs() <= event.getTs();
}

/** One fetch per post per session - `${roomId}|${eventId}` to its in-flight or settled fetch. */
const loads = new Map<string, Promise<void>>();

const emitter = new EventEmitter();
const LOADED = "loaded";

/** Subscribes to "a post's counts just finished loading". Returns an unsubscribe function. */
export function onPostCountsLoaded(listener: (roomId: string, eventId: string) => void): () => void {
    emitter.on(LOADED, listener);
    return () => {
        emitter.off(LOADED, listener);
    };
}

/**
 * Makes sure the newest counts event for `event` is in the room's relations index, fetching it
 * when the post sits outside the synced timeline. Does nothing in a room without a bridge, or
 * when the counts are already known. Failures are swallowed and retried on a later call.
 */
export function ensurePostCountsLoaded(client: MatrixClient, room: Room, event: MatrixEvent): Promise<void> {
    const eventId = event.getId();
    if (!eventId || event.isSending() || !countSenders(room).size) return Promise.resolve();
    if (getPostCountsEvent(room, eventId) || liveTimelineCovers(room, event)) return Promise.resolve();
    const key = `${room.roomId}|${eventId}`;
    let load = loads.get(key);
    if (!load) {
        load = fetchNewest(client, room, event, eventId).catch(() => {
            loads.delete(key);
        });
        loads.set(key, load);
    }
    return load;
}

async function fetchNewest(client: MatrixClient, room: Room, target: MatrixEvent, eventId: string): Promise<void> {
    const { events } = await client.relations(room.roomId, eventId, RelationType.Reference, POST_COUNTS_EVENT_TYPE, {
        dir: Direction.Backward,
        limit: 1,
    });
    const timelineSet = room.getUnfilteredTimelineSet();
    for (const ev of events) {
        const id = ev.getId();
        if (!id || room.findEventById(id)) continue;
        await room.relations.aggregateChildEvent(ev, timelineSet, target);
    }
    emitter.emit(LOADED, room.roomId, eventId);
}

/**
 * The counts to show on `event`, kept up to date as newer counts events arrive. Fetches them once
 * when the post is shown outside the synced timeline.
 */
export function usePostCounts(client: MatrixClient, room: Room | null, event: MatrixEvent): PostCounts | undefined {
    const eventId = event.getId();
    const [, bump] = useReducer((n: number) => n + 1, 0);
    const bridged = !!room && countSenders(room).size > 0;
    useEffect(() => {
        if (!eventId || !room || !bridged) return;
        const onTimeline = (ev: MatrixEvent, evRoom?: Room): void => {
            if (evRoom?.roomId !== room.roomId || ev.getType() !== POST_COUNTS_EVENT_TYPE) return;
            if (ev.getRelation()?.event_id === eventId) bump();
        };
        client.on(RoomEvent.Timeline, onTimeline);
        const unsubscribe = onPostCountsLoaded((loadedRoomId, loadedEventId) => {
            if (loadedRoomId === room.roomId && loadedEventId === eventId) bump();
        });
        void ensurePostCountsLoaded(client, room, event);
        return () => {
            client.off(RoomEvent.Timeline, onTimeline);
            unsubscribe();
        };
    }, [client, room, event, eventId, bridged]);
    return eventId && room && bridged ? getPostCounts(room, eventId) : undefined;
}

/*
 * MSC4501 repost records: a repost is a post in the reposter's own room whose relates_to block
 * points at the original, so it never appears among the original's own relations. This indexes
 * every plain repost record (not quote posts) in the rooms Social has synced or paginated, by the post it reposts, so a
 * post's repost count can include people whose 🔁 reaction never reached its room (a repost sent
 * from a room the reposter isn't in, or a client that sends only the record).
 */

/** Reposted event id to the reposters (reposterOf) of plain repost records of it. */
const repostRecordSenders = new Map<string, Set<string>>();
/** Quoted event id to the senders of quote posts of it. */
const quoteRecordSenders = new Map<string, Set<string>>();

function addSender(map: Map<string, Set<string>>, eventId: string, sender: string): boolean {
    let senders = map.get(eventId);
    if (!senders) {
        senders = new Set();
        map.set(eventId, senders);
    }
    if (senders.has(sender)) return false;
    senders.add(sender);
    return true;
}
const repostRecordListeners = new Set<() => void>();
let indexedClient: MatrixClient | null = null;

/**
 * Who a repost record is from: the user its per-message profile names, when that's a Matrix user ID,
 * otherwise its sender. A repost sent out to several networks comes back as one record from each
 * bridge's bot, each naming the same reposter - confirmed live: one person's repost, from the
 * Fediverse, Bluesky and Nostr bridges' bots, counted as three more reposts besides their 🔁.
 */
function reposterOf(ev: MatrixEvent): string | undefined {
    const id = getPerMessageProfile(ev)?.id;
    return id && /^@[^:]+:.+/.test(id) ? id : ev.getSender();
}

function indexRepostRecord(ev: MatrixEvent): boolean {
    const relation = ev.getContent()?.[MSC4501_RELATES_TO_KEY];
    const sender = reposterOf(ev);
    if (relation?.rel_type !== MSC4501_REL_TYPE_REPOST || typeof relation.event_id !== "string") return false;
    if (!sender || ev.isRedacted()) return false;
    // Quote posts are counted as quotes by the networks, not reposts.
    const map = isPureRepostOf(ev.getContent()) ? repostRecordSenders : quoteRecordSenders;
    return addSender(map, relation.event_id, sender);
}

function watchRepostRecords(client: MatrixClient): void {
    if (indexedClient === client) return;
    indexedClient = client;
    repostRecordSenders.clear();
    quoteRecordSenders.clear();
    for (const room of client.getRooms()) {
        for (const ev of room.getLiveTimeline().getEvents()) indexRepostRecord(ev);
    }
    // Fires for paginated events as well as live ones.
    client.on(RoomEvent.Timeline, (ev: MatrixEvent) => {
        if (indexRepostRecord(ev)) for (const listener of repostRecordListeners) listener();
    });
}

/** Whoever has posted an MSC4501 repost record of `eventId`, among the events Social has seen. */
export function getRepostRecordSenders(eventId: string): ReadonlySet<string> {
    return repostRecordSenders.get(eventId) ?? EMPTY;
}
const EMPTY: ReadonlySet<string> = new Set();

/**
 * The people who reposted the post `eventId` on Matrix: senders of plain repost records of it plus
 * senders of its 🔁 reactions who didn't quote it, each person once.
 */
export function useMatrixReposters(
    client: MatrixClient,
    eventId: string | undefined,
    repostReactions: MatrixEvent[],
): Set<string> {
    watchRepostRecords(client);
    useSyncExternalStore(
        (listener) => {
            repostRecordListeners.add(listener);
            return () => {
                repostRecordListeners.delete(listener);
            };
        },
        () =>
            eventId
                ? `${repostRecordSenders.get(eventId)?.size ?? 0}|${quoteRecordSenders.get(eventId)?.size ?? 0}`
                : "",
    );
    const reposters = new Set<string>(eventId ? getRepostRecordSenders(eventId) : []);
    // Haven's quote posts also put a 🔁 on the original, but the networks count a quote only
    // under quotes, so a 🔁 from someone who quoted this post isn't a repost.
    const quoters = (eventId && quoteRecordSenders.get(eventId)) || EMPTY;
    for (const reaction of repostReactions) {
        const sender = reaction.getSender();
        if (sender && !quoters.has(sender)) reposters.add(sender);
    }
    return reposters;
}
