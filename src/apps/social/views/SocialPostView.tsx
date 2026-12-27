/*
 * Social Overlay — SocialPostView
 *
 * Thread view, X/Twitter-style connected threading.
 *
 * A post opened here ("the focused post") is not necessarily the thread's true root — Haven's own
 * m.thread relation (see sendComment in social-actions.ts) always points at the *immediate* parent,
 * not the root, so a reply-of-a-reply's own event_id chain has to be walked all the way up to find
 * it. What's shown:
 *
 * - Every ancestor between the root and the focused post (root first), each a plain flat row with
 *   no border of its own, connected top-to-bottom by one continuous line down the avatar column.
 *   That line runs into the focused post's own avatar (a short stub reaching its vertical center,
 *   not past it - see .social_PostView_focusedWrap--connected) rather than all the way down
 *   through the focused tile's own content, which is what used to visibly run the line into the
 *   border above the replies list. Nothing renders here at all when the focused post IS the root -
 *   there's no ancestor chain to show, just the focused post followed by its replies.
 * - The focused post itself, also flat/borderless - the *only* tile in the whole view that ever
 *   shows the full date/time instead of the usual relative one, regardless of whether it's also
 *   the root (no more "root and focused both look focused" - see forceFullTimestamp below). Also
 *   the only tile with no click-to-open-thread cursor/hover on its own body (it's already what's
 *   shown) and no content indent (nothing to clear - see SocialEventTile's own isFocused doc).
 * - Below it, only this post's own *direct* replies, oldest first - never replies-of-replies.
 *   Going deeper is always a click away (re-focuses the thread view on that reply, per
 *   onFocusEvent below) rather than shown inline. Unlike the ancestor chain above, replies are
 *   never connected by a line - each one gets a plain top border instead, right up against the
 *   next (and against the focused post above the first one), no gap. That border/touching
 *   contrast with the ancestor chain's borderless/line-connected look is deliberate, matching
 *   this file's own X/Twitter reference layout, not an oversight.
 */

import React, { type JSX, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type MatrixEvent, type Room, RelationType, EventType, ThreadEvent } from "matrix-js-sdk/src/matrix";

import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { SocialEventTile } from "../components/SocialEventTile";
import { sendLike, undoLike, sendComment, sendPostReadReceipt } from "../utils/social-actions";
import { markThreadRead } from "../utils/markThreadRead";
import { processSlashCommand } from "../utils/socialSlashCommands";
import { getProfileOwnerUserId } from "../utils/room-classifier";
import { immediateParentId, threadRootId } from "../utils/thread-relations";
import { rememberedParentId, rememberedThreadRootId, rememberPostRelation } from "../utils/postRelationMemory";
import { ensureThreadRepliesLoaded, getLoadedThreadReplies } from "../utils/threadReplies";
import { ensurePostReactionsLoaded } from "../utils/postReactions";
import { getMyReactions } from "../../../../element-web/apps/web/src/components/views/rooms/EventTile/ReactionsRowAdapter";
import { SocialBackButton } from "../components/SocialRoomBar";
import { NotificationsButton } from "../components/NotificationsButton";
import { type PostAttachmentFile } from "../utils/stagedSticker";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ThreadNode {
    event: MatrixEvent;
    myLikeEventId: string | undefined;
    myRepostEventId: string | undefined;
    /** Count of direct replies to this node (shown on its own Reply button). */
    replyCount: number;
    /** The focused post's own author's first (oldest) reply to *this* node, if any - only ever
     *  populated on a top-level direct-reply node, never recursively on this field's own value (no
     *  further chaining), matching Twitter's own "the person whose post you're viewing replied to a
     *  reply" treatment: shown directly beneath the reply it targets, connected by a line down the
     *  avatar column rather than the plain top border every other direct reply gets - see
     *  &_replyMain--connected/&_replyOfReply's own CSS. */
    replyOfReply?: ThreadNode;
}

// ---------------------------------------------------------------------------
// Thread-structure helpers
// ---------------------------------------------------------------------------
// immediateParentId / threadRootId now live in utils/thread-relations.ts, shared with
// SocialHomeView/SocialRoomView so every view resolves a reply's parent/root the same way.

/**
 * Walks up the immediate-parent chain from `event` to the true thread root, root-first, not
 * including `event` itself. Stops (rather than throwing) on a cycle or a parent that's missing
 * after a fetch attempt — same graceful-degradation spirit as the rest of this app.
 */
/**
 * Haven: the post `e` replies to. A deleted post has lost its own relation, so for one of those this
 * falls back to what postRelationMemory recorded before it was deleted.
 */
function parentOf(e: MatrixEvent): string | undefined {
    const id = e.getId();
    return immediateParentId(e) ?? (id && e.isRedacted() ? rememberedParentId(id) : undefined);
}

/** Haven: the thread root of `e`, with the same fallback as parentOf for a deleted post. */
function rootOf(e: MatrixEvent): string | undefined {
    const id = e.getId();
    return threadRootId(e) ?? (id && e.isRedacted() ? rememberedThreadRootId(id) : undefined);
}

async function fetchEvent(
    client: ReturnType<typeof useMatrixClientContext>,
    room: Room,
    eventId: string,
): Promise<MatrixEvent | null> {
    const local = room.findEventById(eventId);
    if (local) return local;
    try {
        const fetched = new (await import("matrix-js-sdk/src/matrix")).MatrixEvent(
            await client.fetchRoomEvent(room.roomId, eventId),
        );
        rememberPostRelation(fetched);
        return fetched;
    } catch {
        return null;
    }
}

async function findThreadAncestors(
    client: ReturnType<typeof useMatrixClientContext>,
    room: Room,
    event: MatrixEvent,
): Promise<MatrixEvent[]> {
    const ancestors: MatrixEvent[] = [];
    let current = event;
    const seen = new Set<string>([event.getId()!]);
    // Haven: the thread root as last known on the way up. A deleted post may not say where it sat
    // (see parentOf), but the reply below it still names the thread's root.
    let knownRootId = rootOf(event);
    const pushRoot = async (): Promise<void> => {
        if (!knownRootId || seen.has(knownRootId)) return;
        const root = await fetchEvent(client, room, knownRootId);
        if (root) ancestors.push(root);
    };
    for (;;) {
        knownRootId = rootOf(current) ?? knownRootId;
        const parentId = parentOf(current);
        if (!parentId) {
            // Haven: a deleted post with no known parent - still connect the chain to the root,
            // even if the posts in between can't be shown.
            if (current.isRedacted()) await pushRoot();
            break;
        }
        if (seen.has(parentId)) break;
        const parent = await fetchEvent(client, room, parentId);
        if (!parent) {
            // The immediate-parent lookup (preferring m.in_reply_to) didn't resolve to
            // anything real - can happen when a bridge's own m.in_reply_to names the *other
            // side's* own parent message (e.g. the original fediverse toot being replied to)
            // rather than anything that was ever mirrored into this room as Matrix content.
            // Falling back to the thread's own root (always spec-guaranteed correct, regardless
            // of what m.in_reply_to says) means the walk still reaches a real ancestor - the
            // true root specifically - instead of stopping short and leaving nothing above the
            // focused post at all, even if some intermediate hop couldn't be resolved.
            await pushRoot();
            break;
        }
        ancestors.push(parent);
        seen.add(parentId);
        current = parent;
    }
    return ancestors.reverse();
}

/** Haven: stands in for a deleted post in a thread, lined up with a flat tile so the line connects. */
function DeletedPostTile({ onOpen }: { onOpen?: () => void }): JSX.Element {
    const content = (
        <>
            <div className="social_DeletedPost_avatar" />
            <span className="social_DeletedPost_text">This post was deleted.</span>
        </>
    );
    // In the replies list it opens, so the replies under it can be reached.
    return onOpen ? (
        <button type="button" className="social_DeletedPost social_DeletedPost--button" onClick={onOpen}>
            {content}
        </button>
    ) : (
        <div className="social_DeletedPost">{content}</div>
    );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

interface Props {
    event: MatrixEvent;
    room: Room;
    onBack: () => void;
    /** Whether the notifications panel is open, and what toggles it, for the bar's own
     *  notifications button. Without these, the page leaves notifications to SocialHomeView's
     *  floating button. */
    notificationsOpen?: boolean;
    onToggleNotifications?: () => void;
    /** Told whether the bar (with its own notifications button) is showing. */
    onBarShown?: (shown: boolean) => void;
    /** Forwarded to SocialEventTile — see SocialEventTile's Props doc. */
    pillsGeneration?: number;
    /** Forwarded to SocialEventTile — navigates to the sender's Social profile. */
    onViewUser?: (userId: string) => void;
    /** Forwarded to SocialEventTile — opens the stock member-info right panel for the sender. */
    onOpenUserPanel?: (userId: string, room: Room) => void;
    /** Forwarded to SocialEventTile — see its Props doc. */
    onNavigateToProfile?: () => void;
    /** Forwarded to SocialEventTile — see its Props doc. */
    onRoomClick?: (roomId: string) => void;
    /** Re-focuses this same thread view on a different event in the same room — used for clicking
     *  an ancestor tile, or any reply tile's own card body (per SocialEventTile's own
     *  handleArticleClick), to go deeper/back up the chain without leaving the thread view. Thread
     *  relations never cross rooms, so every tile rendered here is always in `room`. */
    onFocusEvent?: (event: MatrixEvent) => void;
    /** Opens a brand new thread view for an event in a *different* room — needed because a tile
     *  rendered here can still embed a repost/quote card pointing at a post from another room
     *  entirely (reposts routinely cross rooms, unlike replies). Without this, SocialEventTile's
     *  onViewThread had nowhere to send a cross-room target, and the click silently did nothing. */
    onNavigateToThread?: (event: MatrixEvent, room: Room) => void;
    /** Plays a brief highlight-and-fade on the focused post's own tile (not ancestors/replies) -
     *  set by callers when this view was opened by resolving a direct/external link to `event`,
     *  mirroring Element's own permalink highlight convention in the normal room timeline. Left
     *  false/omitted for regular in-app navigation (clicking a feed card, re-focusing via
     *  onFocusEvent). */
    highlightFocusedPost?: boolean;
}

export function SocialPostView({
    event,
    room,
    onBack,
    notificationsOpen = false,
    onToggleNotifications,
    onBarShown,
    pillsGeneration,
    onViewUser,
    onOpenUserPanel,
    onNavigateToProfile,
    onRoomClick,
    onFocusEvent,
    onNavigateToThread,
    highlightFocusedPost,
}: Props): JSX.Element {
    const client = useMatrixClientContext();
    const myUserId = client.getUserId() ?? "";
    const focusedEventId = event.getId()!;

    // The bar has its own notifications button, in place of SocialHomeView's floating one.
    const hasBarNotifications = !!onToggleNotifications;
    useEffect(() => {
        if (!hasBarNotifications) return;
        onBarShown?.(true);
        return () => onBarShown?.(false);
    }, [hasBarNotifications, onBarShown]);

    // Use a tick counter so useMemo re-reads room/thread state on any update.
    const [tick, setTick] = useState(0);
    const refresh = useCallback(() => setTick((t) => t + 1), []);

    useEffect(() => {
        room.on("Room.timeline" as any, refresh);
        room.on("Room.localEchoUpdated" as any, refresh);
        // Haven: a post deleted while it's open turns into the "deleted" placeholder below.
        room.on("Room.redaction" as any, refresh);
        return () => {
            room.off("Room.timeline" as any, refresh);
            room.off("Room.localEchoUpdated" as any, refresh);
            room.off("Room.redaction" as any, refresh);
        };
    }, [room, refresh]);

    // Opening a post (arriving here as the focused post, whether via a click or a matrix.to link)
    // counts as reading it, even if it was never scrolled through in a room timeline.
    useEffect(() => {
        void sendPostReadReceipt(client, room.roomId, focusedEventId);
    }, [client, room, focusedEventId]);

    // Ancestor chain (root-first, excluding the focused post) — resolved async since a distant
    // ancestor may need fetching (see findThreadAncestors).
    const [ancestors, setAncestors] = useState<MatrixEvent[]>([]);
    useEffect(() => {
        let cancelled = false;
        setAncestors([]);
        void findThreadAncestors(client, room, event).then((chain) => {
            if (!cancelled) setAncestors(chain);
        });
        return () => {
            cancelled = true;
        };
    }, [client, room, event]);

    // The whole thread's true root id (ancestors are root-first - see findThreadAncestors), i.e.
    // the focused post itself when it has no ancestors at all.
    const rootEventId = ancestors.length > 0 ? ancestors[0].getId()! : focusedEventId;

    // Scrolls the focused post's own tile into view - without this, opening a reply deep in a long
    // thread (whether via a "reply to X's post" link from outside, or re-focusing on a different
    // reply/ancestor tile within an already-open thread view) leaves the scroll position wherever it
    // previously was, which for a long ancestor chain means the focused post is nowhere near the
    // visible area - the view just shows the top of the thread (the root) instead of the post
    // actually being looked at. ancestors.length in the deps (not just focusedEventId) is needed
    // because ancestors resolve asynchronously after this component mounts/re-focuses (see
    // findThreadAncestors) - the focused tile's real on-screen position only settles once the
    // ancestor chain above it has actually rendered, so this fires again once that lands.
    const focusedTileRef = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        focusedTileRef.current?.scrollIntoView({ block: "start" });
    }, [focusedEventId, ancestors.length]);

    // Backfills the root's own Thread timeline until every reply the server knows about (per its
    // bundled thread.length count - the "N replies" header) is actually loaded locally, not just
    // whatever came in via the initial /sync's bundled summary + live timeline. Needed because
    // Haven's own replies always target their *immediate* parent, not the true root (see this file's
    // header comment) - Synapse still assigns every nested reply the SAME underlying thread id as
    // its ancestor (confirmed via MatrixEvent.threadRootId falling back to the server-stamped
    // io.element.thread_id once an event's own Thread membership is resolved), so the root's own
    // Thread genuinely does contain the whole nested tree once fully paginated - it just usually
    // isn't yet, which is what left most replies invisible (thread.length said 19, thread.events had
    // only 2-11 actually loaded). ensureThread's own call sites elsewhere in this component (inside
    // getDirectReplies, itself called from the directReplies useMemo below) already guarantee this
    // Thread exists by the time this effect runs. A hard iteration cap guards against spinning
    // forever if thread.length and the true paginatable event count ever permanently disagree (e.g.
    // some replies redacted/inaccessible).
    useEffect(() => {
        const thread = room.getThread(rootEventId);
        if (!thread) return;
        let cancelled = false;
        const onUpdate = (): void => {
            if (!cancelled) refresh();
        };
        thread.on(ThreadEvent.Update, onUpdate);
        void (async () => {
            const MAX_ITERATIONS = 20;
            for (let i = 0; !cancelled && i < MAX_ITERATIONS && thread.events.length < thread.length; i++) {
                const more = await client
                    .paginateEventTimeline(thread.liveTimeline, { backwards: true, limit: 50 })
                    .catch(() => false);
                if (!more) break;
            }
        })();
        return () => {
            cancelled = true;
            thread.off(ThreadEvent.Update, onUpdate);
        };
    }, [client, room, rootEventId, refresh]);

    // Haven: with the post open, its replies are read too, as in stock's thread view, so the thread
    // leaves the Threads Activity Centre. Only while the window is in front, as SocialRoomPage marks
    // posts; tick runs this again as replies load or arrive.
    useEffect(() => {
        const markRead = (): void => {
            if (document.hidden || !document.hasFocus()) return;
            markThreadRead(room, client, rootEventId).catch(() => {});
        };
        markRead();
        window.addEventListener("focus", markRead);
        document.addEventListener("visibilitychange", markRead);
        return () => {
            window.removeEventListener("focus", markRead);
            document.removeEventListener("visibilitychange", markRead);
        };
    }, [client, room, rootEventId, tick]);

    // Every event the SERVER knows declares an m.thread relation targeting the root, fetched
    // directly via the /relations API (every page - see utils/threadReplies.ts) rather than relying
    // on whatever's already synced locally. Needed because a reply that gets edited almost
    // immediately can end up with only its EDIT event ever separately synced into the room's local
    // timeline/thread model - the original send itself (which is what actually carries the real
    // m.thread/m.in_reply_to relation data) may never be locally cached at all, even though it's a
    // perfectly real, permanently existing event server-side - and because a room the account has
    // left never fills the root's local Thread at all. Without this, such a reply (and anything
    // replying to IT in turn) would be silently invisible no matter how thoroughly the local
    // room/thread events are scanned. Failures resolve to [] - local-only data (already covered
    // by getDirectReplies' other pools) is still better than nothing.
    const [rootRelationEvents, setRootRelationEvents] = useState<MatrixEvent[]>(
        () => getLoadedThreadReplies(room.roomId, rootEventId) ?? [],
    );
    useEffect(() => {
        let cancelled = false;
        setRootRelationEvents(getLoadedThreadReplies(room.roomId, rootEventId) ?? []);
        void ensureThreadRepliesLoaded(client, room, rootEventId).then((events) => {
            if (!cancelled) setRootRelationEvents(events);
        });
        return () => {
            cancelled = true;
        };
    }, [client, room, rootEventId]);

    // Ensures a Thread object exists for `parent` before reading its children — without this,
    // matrix-js-sdk drops thread-relation events with nowhere local to route them into instead of
    // ever surfacing them (see sendComment's own identical use of this for the same reason).
    // Idempotent (Room.createThread returns the existing Thread if one's already there).
    const ensureThread = useCallback(
        (parent: MatrixEvent): void => {
            const id = parent.getId();
            if (id && !room.getThread(id)) {
                room.createThread(id, parent, [], false);
            }
        },
        [room],
    );

    // Direct (one level down) replies to `parent`, oldest first, with this user's own 👍 state.
    const getDirectReplies = useCallback(
        (parent: MatrixEvent): ThreadNode[] => {
            ensureThread(parent);
            const parentId = parent.getId()!;
            const thread = room.getThread(parentId);
            const threadEvts: MatrixEvent[] = thread ? thread.events : [];

            // Some replies (e.g. from external bridges/clients following the strict Matrix spec
            // convention) always point their own m.thread relation at the thread's TRUE root
            // rather than their own immediate parent, unlike Haven's own sendComment (see this
            // file's header comment) - so a non-root parent's own Thread object can be
            // structurally empty even though it has real direct replies, because those replies
            // actually live under the root's own Thread instead. Merging the root's own thread
            // events in here too means direct replies are found regardless of which convention
            // produced them.
            let rootThreadEvts: MatrixEvent[] = [];
            if (parentId !== rootEventId) {
                const rootEvent = ancestors[0] ?? room.findEventById(rootEventId);
                if (rootEvent) ensureThread(rootEvent);
                const rootThread = room.getThread(rootEventId);
                rootThreadEvts = rootThread ? rootThread.events : [];
            }

            const live: MatrixEvent[] = room.getLiveTimeline().getEvents();
            const pending: MatrixEvent[] = (room as any).getPendingEvents?.() ?? [];

            const seen = new Set<string>();
            const all: MatrixEvent[] = [];
            for (const e of [...live, ...pending, ...threadEvts, ...rootThreadEvts, ...rootRelationEvents]) {
                const id = e.getId();
                if (id && !seen.has(id)) {
                    seen.add(id);
                    all.push(e);
                }
            }
            // `all`'s own order (live timeline first, in true order, then pending/thread events) -
            // used below as a tiebreaker when getTs() is equal (e.g. a bridge backfilling several
            // replies with one shared batch timestamp - see SocialHomeView's aggregatePosts for the
            // same fix and fuller explanation).
            const timelineIndex = new Map<string, number>();
            all.forEach((e, i) => {
                const id = e.getId();
                if (id) timelineIndex.set(id, i);
            });

            // Read my own like/repost state per-reply via the room's own relations aggregation
            // (room.relations.getChildEventsForEvent), not by scanning `all` for annotations - `all`
            // is built from live/pending/thread events, which reliably carries real reply MESSAGES
            // but not necessarily every individual reaction event pointed at them (Synapse can
            // aggregate/report a reaction's *count* without that specific reaction event ever
            // landing in a synced timeline/thread window) - see SocialHomeView's aggregatePosts for
            // the same fix and fuller explanation.
            for (const e of all) rememberPostRelation(e);
            // Haven: a deleted post shows (as a placeholder) only when someone replied to it, so the
            // conversation below it stays connected. Its parent is the one remembered from before
            // it was deleted (see postRelationMemory.ts).
            const hasReplies = (id: string): boolean => all.some((child) => immediateParentId(child) === id);
            const isChildOfParent = (e: MatrixEvent): boolean =>
                e.isRedacted() ? parentOf(e) === parentId && hasReplies(e.getId()!) : immediateParentId(e) === parentId;
            return all
                .filter(isChildOfParent)
                .sort((a, b) => {
                    const tsDiff = a.getTs() - b.getTs();
                    if (tsDiff !== 0) return tsDiff;
                    return (timelineIndex.get(a.getId()!) ?? 0) - (timelineIndex.get(b.getId()!) ?? 0);
                })
                .map((e) => {
                    const eid = e.getId()!;
                    const reactions = room.relations.getChildEventsForEvent(
                        eid,
                        RelationType.Annotation,
                        EventType.Reaction,
                    );
                    const myReactions = getMyReactions(reactions, myUserId) ?? [];
                    return {
                        event: e,
                        myLikeEventId: myReactions.find((r) => r.getContent()?.["m.relates_to"]?.key === "👍")?.getId(),
                        myRepostEventId: myReactions
                            .find((r) => r.getContent()?.["m.relates_to"]?.key === "🔁")
                            ?.getId(),
                        replyCount: 0,
                    };
                });
        },
        [room, myUserId, ensureThread, rootEventId, ancestors, rootRelationEvents],
    );

    // The reply-count badge shown on `node`'s own card: its direct replies only, for every node
    // the thread root included - replies-of-replies are counted on the reply they answer, never
    // added to the root's total (the same count Feed/Room view show - see replyCountFor).
    const replyCountForNode = useCallback(
        (node: MatrixEvent): number => getDirectReplies(node).length,
        [getDirectReplies],
    );

    // Each ancestor's own like/repost state, keyed by event id - same lookup as the focused post's
    // own below and getDirectReplies' per-reply version, just run once per ancestor instead of once.
    // Without this, ancestors (root included) were rendered with `isLiked={false}` hardcoded and no
    // `onLike`/`onReply` handler passed at all: LikeButton disables itself whenever `onLike` is
    // missing (see its own `disabled={likeBusy || !onLike}`), and openReplyDialog silently no-ops
    // the same way when `onReply` is missing - so the thread root's (and any other ancestor's) Like
    // and Reply buttons did nothing at all whenever a reply beneath it was the focused post.
    const ancestorLikeState = useMemo(() => {
        const map = new Map<string, { myLikeEventId: string | undefined; myRepostEventId: string | undefined }>();
        for (const ancestor of ancestors) {
            const id = ancestor.getId()!;
            const reactions = room.relations.getChildEventsForEvent(id, RelationType.Annotation, EventType.Reaction);
            const myReactions = getMyReactions(reactions, myUserId) ?? [];
            map.set(id, {
                myLikeEventId: myReactions.find((r) => r.getContent()?.["m.relates_to"]?.key === "👍")?.getId(),
                myRepostEventId: myReactions.find((r) => r.getContent()?.["m.relates_to"]?.key === "🔁")?.getId(),
            });
        }
        return map;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tick, ancestors, room, myUserId]);

    // The focused post's own like/repost state + total direct-reply count (for its Reply button).
    const { myLikeEventId, myRepostEventId, replyCount } = useMemo(() => {
        const count = replyCountForNode(event);
        // Read via the room's own relations aggregation (room.relations.getChildEventsForEvent),
        // not by scanning live/pending/thread events for annotations pointing at focusedEventId -
        // see getDirectReplies' own comment (same fix) for why that scan is unreliable for
        // reactions specifically.
        const reactions = room.relations.getChildEventsForEvent(
            focusedEventId,
            RelationType.Annotation,
            EventType.Reaction,
        );
        const myReactions = getMyReactions(reactions, myUserId) ?? [];
        const liked = myReactions.find((r) => r.getContent()?.["m.relates_to"]?.key === "👍")?.getId();
        const reposted = myReactions.find((r) => r.getContent()?.["m.relates_to"]?.key === "🔁")?.getId();
        return { myLikeEventId: liked, myRepostEventId: reposted, replyCount: count };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tick, replyCountForNode, event, room, focusedEventId, myUserId]);

    // Only this post's own direct replies, oldest first (getDirectReplies already sorts that way) -
    // never replies-of-replies, per this file's own header comment - with one deliberate exception:
    // if the focused post's own author has replied to a given reply, their first (oldest) such
    // reply rides along as that node's own `replyOfReply` (see ThreadNode's own doc for why - one
    // level only, never recursively chased further).
    const directReplies: ThreadNode[] = useMemo(() => {
        const focusedAuthorId = event.getSender();
        return getDirectReplies(event).map((node) => {
            const children = getDirectReplies(node.event);
            const replyOfReplyNode = children.find((child) => child.event.getSender() === focusedAuthorId);
            return {
                ...node,
                replyCount: children.length,
                replyOfReply: replyOfReplyNode
                    ? { ...replyOfReplyNode, replyCount: getDirectReplies(replyOfReplyNode.event).length }
                    : undefined,
            };
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tick, getDirectReplies, event]);

    // Every post shown here gets its full reaction set fetched from the server - see
    // utils/postReactions.ts for why the locally synced timeline alone undercounts them for older
    // posts. Done here rather than in every SocialEventTile so the Feed/profile lists don't fire a
    // request per post while scrolling; this view only ever shows a handful. refresh() re-reads
    // this view's own "did I like/repost this" state once a load lands, since that's derived
    // from the same relations index.
    const shownEvents = useMemo(
        () => [
            event,
            ...ancestors,
            ...directReplies.flatMap((node) =>
                node.replyOfReply ? [node.event, node.replyOfReply.event] : [node.event],
            ),
        ],
        [event, ancestors, directReplies],
    );
    // Keyed on the shown ids, not shownEvents itself - directReplies is rebuilt on every refresh(),
    // so depending on the array would re-run this after every load's own refresh(), forever.
    const shownEventIds = shownEvents.map((e) => e.getId()).join(",");
    const shownEventsRef = useRef(shownEvents);
    shownEventsRef.current = shownEvents;
    useEffect(() => {
        let cancelled = false;
        for (const shownEvent of shownEventsRef.current) {
            void ensurePostReactionsLoaded(client, room, shownEvent).then(() => {
                if (!cancelled) refresh();
            });
        }
        return () => {
            cancelled = true;
        };
    }, [client, room, shownEventIds, refresh]);

    const handleLikeFor = useCallback(
        async (targetEventId: string, targetLikeEventId: string | undefined) => {
            if (targetLikeEventId) {
                await undoLike(client, room.roomId, targetLikeEventId);
            } else {
                await sendLike(client, room.roomId, targetEventId);
            }
        },
        [client, room.roomId],
    );

    // Every reply here is flat against its own direct parent (see file header) — the parent to
    // reply to is always whichever tile's own Reply button was clicked, forwarded through
    // SocialEventTile's onReply prop, not always the focused post itself.
    const handleReplyTo = useCallback(
        async (parentEventId: string, body: string, file?: PostAttachmentFile) => {
            // Same media-skips-slash-commands reasoning as the top-level post composers.
            if (file) {
                await sendComment(client, room.roomId, body, parentEventId, file);
                refresh();
                return;
            }
            const result = await processSlashCommand(client, room.roomId, body);
            if (!result.handled) {
                await sendComment(
                    client,
                    room.roomId,
                    result.body,
                    parentEventId,
                    undefined,
                    result.formattedBody,
                    result.isEmote,
                );
            }
            // handled (ran as a command, or declined/errored) - nothing left to send as a reply.
            refresh();
        },
        [client, room.roomId, refresh],
    );

    // This room's own name is already shown by its own header (SocialRoomView, or wherever else
    // this thread view was opened from) - redundant on every post here, not just the profile
    // owner's own, since a reply/repost by someone else still lands in this same room.
    const hideRoomName = !!getProfileOwnerUserId(room);

    // Every tile shown here (ancestors, focused post, 1st/2nd-level replies) is always in `room` -
    // thread relations never cross rooms - so a click on the tile itself, or a same-room quoted/
    // reposted card inside it, re-focuses this same thread view via onFocusEvent. An *embedded*
    // repost/quote card can still point at a post from a different room entirely though (reposts
    // routinely cross rooms, unlike replies) - that case needs onNavigateToThread to actually open
    // it, since onFocusEvent only ever re-targets within `room` and would otherwise silently do
    // nothing (the original bug behind "clicking the repost card doesn't open the post").
    const handleViewThread = useCallback(
        (target: MatrixEvent, targetRoom: Room) => {
            if (targetRoom === room) {
                onFocusEvent?.(target);
            } else {
                onNavigateToThread?.(target, targetRoom);
            }
        },
        [room, onFocusEvent, onNavigateToThread],
    );

    const tileProps = {
        pillsGeneration,
        onViewUser,
        onOpenUserPanel,
        onNavigateToProfile,
        onRoomClick,
        onViewThread: handleViewThread,
    };

    return (
        <div className="social_PostView">
            <div className="social_PostView_backBar">
                <SocialBackButton onClick={onBack} />
                {onToggleNotifications && (
                    <NotificationsButton onToggle={onToggleNotifications} inline active={notificationsOpen} />
                )}
            </div>

            {/* Ancestor chain + focused post. &_ancestors draws one continuous line down the avatar
                column behind just the ancestor tiles; &_focusedWrap--connected picks up from there
                with a short stub reaching into the focused avatar's own center (see both rules'
                own CSS comments for why they're split rather than one line spanning the whole
                group). Only rendered as a connected group when there's at least one ancestor -
                nothing here at all when the focused post is the thread root. */}
            <div className="social_PostView_thread">
                {ancestors.length > 0 && (
                    <div className="social_PostView_ancestors">
                        {ancestors.map((ancestor) => {
                            const ancestorId = ancestor.getId()!;
                            const likeState = ancestorLikeState.get(ancestorId);
                            return (
                                <div className="social_PostView_threadItem" key={ancestorId}>
                                    {ancestor.isRedacted() ? (
                                        <DeletedPostTile />
                                    ) : (
                                        <SocialEventTile
                                            event={ancestor}
                                            room={room}
                                            isLiked={!!likeState?.myLikeEventId}
                                            isReposted={!!likeState?.myRepostEventId}
                                            replyCount={replyCountForNode(ancestor)}
                                            hideRoomName={hideRoomName}
                                            onLike={() => handleLikeFor(ancestorId, likeState?.myLikeEventId)}
                                            onReply={(body, file) => handleReplyTo(ancestorId, body, file)}
                                            flat
                                            {...tileProps}
                                        />
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
                <div
                    className={`social_PostView_focusedWrap${ancestors.length > 0 ? " social_PostView_focusedWrap--connected" : ""}`}
                >
                    <div className="social_PostView_threadItem" ref={focusedTileRef}>
                        {event.isRedacted() ? (
                            // Haven: a deleted post's tile has no content left and renders nothing,
                            // which left a link to one (say from a bridge's notification) opening a
                            // blank page. Its replies, if any, still show below.
                            <DeletedPostTile />
                        ) : (
                            <SocialEventTile
                                // Unlike every other SocialEventTile render site (ancestors' own wrapping
                                // div above, replies list below, home feed, room view), this one sits in a
                                // fixed, unkeyed position rather than inside a .map() over a list - so when
                                // this view re-focuses on a different post (e.g. clicking through from a
                                // reply up to the thread root), React was reusing the very same component
                                // instance instead of remounting it, since neither the event prop nor its
                                // position in the tree looked "new" to React. SocialEventTile's own reaction
                                // state only initializes once per mount (see its own comment on `reactions`)
                                // and has no effect that resets it on an event *identity* change, only on a
                                // Relations object coming into existence for the first time - so the old
                                // post's reactions (a real reaction on a totally different event) kept
                                // showing on whatever post got focused next. Keying by event id forces a
                                // fresh mount whenever the focused post is actually a different event.
                                key={focusedEventId}
                                event={event}
                                room={room}
                                isLiked={!!myLikeEventId}
                                isReposted={!!myRepostEventId}
                                replyCount={replyCount}
                                hideRoomName={hideRoomName}
                                onLike={() => handleLikeFor(focusedEventId, myLikeEventId)}
                                onReply={(body, file) => handleReplyTo(focusedEventId, body, file)}
                                // The only tile in this whole view that ever shows the full date/time - not
                                // ancestors, not even the thread root when it isn't also the focused post.
                                forceFullTimestamp
                                isHighlighted={highlightFocusedPost}
                                flat
                                isFocused
                                {...tileProps}
                            />
                        )}
                    </div>
                </div>
            </div>

            {/* This post's own direct replies only, oldest first - never replies-of-replies, see
                this file's own header comment - EXCEPT the one case a reply's own `replyOfReply`
                covers (the focused post's own author replying back to that reply): that one rides
                directly beneath it, connected by a line rather than a border, exactly like Twitter's
                own treatment of the same situation. Every other boundary here (between direct
                replies, and above the first one) is a plain top border, not a connecting line.
                Nothing renders here at all when there are none - no empty-state placeholder. */}
            {directReplies.length > 0 && (
                <div className="social_PostView_replies">
                    {directReplies.map((node) => {
                        const replyOfReply = node.replyOfReply;
                        const mainTile = (
                            <div className="social_PostView_threadItem">
                                {node.event.isRedacted() ? (
                                    <DeletedPostTile onOpen={() => onFocusEvent?.(node.event)} />
                                ) : (
                                    <SocialEventTile
                                        event={node.event}
                                        room={room}
                                        isLiked={!!node.myLikeEventId}
                                        isReposted={!!node.myRepostEventId}
                                        replyCount={node.replyCount}
                                        hideRoomName={true}
                                        onReply={(body, file) => handleReplyTo(node.event.getId()!, body, file)}
                                        onLike={() => handleLikeFor(node.event.getId()!, node.myLikeEventId)}
                                        flat
                                        {...tileProps}
                                    />
                                )}
                            </div>
                        );
                        return (
                            <div className="social_PostView_replyItem" key={node.event.getId()}>
                                {replyOfReply ? (
                                    <div className="social_PostView_replyMain--connected">{mainTile}</div>
                                ) : (
                                    mainTile
                                )}
                                {replyOfReply && (
                                    <div className="social_PostView_replyOfReply">
                                        <div className="social_PostView_threadItem">
                                            <SocialEventTile
                                                event={replyOfReply.event}
                                                room={room}
                                                isLiked={!!replyOfReply.myLikeEventId}
                                                isReposted={!!replyOfReply.myRepostEventId}
                                                replyCount={replyOfReply.replyCount}
                                                hideRoomName={true}
                                                onReply={(body, file) =>
                                                    handleReplyTo(replyOfReply.event.getId()!, body, file)
                                                }
                                                onLike={() =>
                                                    handleLikeFor(
                                                        replyOfReply.event.getId()!,
                                                        replyOfReply.myLikeEventId,
                                                    )
                                                }
                                                flat
                                                {...tileProps}
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
