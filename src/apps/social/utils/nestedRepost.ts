/*
 * Social Overlay - nestedRepost
 *
 * A repost of a repost. The snapshot embedded in the outer repost is itself a post that reposted
 * something else, and its own relates_to survives inside the snapshot when the outer relation is a
 * normal (non-content_inline) one. Rendered flat, that snapshot's own text/media - which, for a
 * boost, is really the *original* author's - ends up under the middle reposter's name, as though
 * they'd said it. So SocialEventTile splits it: the card shows the middle reposter, and the original
 * post renders in a second, nested card under its own "reposted X's post" line.
 *
 * The decisions about *when* that applies live here (pure, so they can be tested without rendering
 * the whole tile); SocialEventTile only renders the result.
 */

import { PER_MESSAGE_PROFILE_KEY } from "../../../../element-web/apps/web/src/utils/PerMessageProfile";
import { hasOwnMedia, hasPostBodyOverride } from "./postBody";
import { parsePermalink } from "../../../../element-web/apps/web/src/utils/permalinks/Permalinks";
import { ownText } from "./postFallback";
import { MSC4501_RELATES_TO_KEY, MSC4501_REL_TYPE_REPOST } from "./room-classifier";

type Content = Record<string, any>;

/** The subset of an MSC4501 repost relation this cares about. */
export interface RepostRelation {
    rel_type?: string;
    content_inline?: boolean;
    content?: Content;
    [key: string]: any;
}

export interface NestedRepost {
    /** The middle reposter's relation to the original post (the one nested inside the snapshot). */
    relation: RepostRelation;
    /** The original post's own content snapshot, before body resolution/header stripping. */
    sourceContent: Content;
    /**
     * Whether the middle reposter's own snapshot has anything of its own to show. When the nested
     * relation was content_inline the whole snapshot *is* the original post's content, all of which
     * renders in the nested card instead, so there's nothing left for the middle card.
     */
    middleHasOwnContent: boolean;
}

/**
 * content_inline reuses a whole event's own `content` as the embedded snapshot - but that object
 * also carries fields describing the *wrapper* event itself, not the post being embedded:
 * - its own relates_to. Left in, it makes the snapshot look like it's itself a repost of whatever
 *   it points at.
 * - its MSC4144 per-message profile, which names whoever sent the wrapper. Left in, the embedded
 *   card shows the reposter's name and avatar in place of the original author's. Confirmed live: a
 *   bridge relaying a user's repost with their per-message profile showed that user on the card.
 * Stripped once, here, rather than at every consumer.
 */
export function withoutWrapperOnlyFields<T extends Content | undefined>(c: T): T {
    if (!c || !(MSC4501_RELATES_TO_KEY in c || PER_MESSAGE_PROFILE_KEY in c)) return c;
    const { [MSC4501_RELATES_TO_KEY]: _relatesTo, [PER_MESSAGE_PROFILE_KEY]: _profile, ...rest } = c;
    return rest as T;
}

/**
 * Works out whether the snapshot embedded in a repost is itself a repost, and if so what it
 * reposted. Only ever one level deep: whatever the nested post might be reposting in turn is never
 * looked at (this is only ever called with the outer repost's own snapshot).
 *
 * @param repostOfSourceContent the outer repost's embedded snapshot, un-resolved and un-stripped.
 * @returns undefined for an ordinary post, or a repost whose nested relation has no snapshot to show
 *   (which falls back to the plain single-card rendering).
 */
export function resolveNestedRepost(repostOfSourceContent: Content | undefined): NestedRepost | undefined {
    const candidate = repostOfSourceContent?.[MSC4501_RELATES_TO_KEY] as RepostRelation | undefined;
    if (candidate?.rel_type !== MSC4501_REL_TYPE_REPOST) return undefined;

    const sourceContent = candidate.content_inline
        ? withoutWrapperOnlyFields(repostOfSourceContent)
        : candidate.content;
    if (!sourceContent) return undefined;

    return { relation: candidate, sourceContent, middleHasOwnContent: !candidate.content_inline };
}

/**
 * Whether the middle reposter's card shows its own caption. For a plain repost (not nested) the
 * card always shows the body as before; for a nested one only a genuine MSC4501 body override the
 * middle reposter added themselves counts - never the stock permalink filler content_inline carries.
 */
export function showsMiddleRepostBody(
    nested: NestedRepost | undefined,
    repostOfSourceContent: Content | undefined,
): boolean {
    return !nested || (nested.middleHasOwnContent && hasPostBodyOverride(repostOfSourceContent));
}

/** Whether the middle reposter's card shows the media in its own snapshot (see NestedRepost.middleHasOwnContent). */
export function showsMiddleRepostMedia(nested: NestedRepost | undefined): boolean {
    return !nested || nested.middleHasOwnContent;
}

/** The post a plain repost reposted, as `sendRepost` takes it. */
export interface RepostedOriginal {
    event_id: string;
    room_id: string;
    sender: string;
    displayname?: string;
    via?: string[];
    /** The repost's copy of the post (its relation's content, or for content_inline the repost's
     *  own content without its wrapper fields). The real event's content is better when at hand. */
    content: Content;
}

/**
 * Whether a repost is a bare one: nothing of the reposter's own, only the post it reposted. A quote
 * post (words or media of its own) never is, since its own content is what someone reposting it
 * usually means to share; what it quoted is a click away to repost on its own.
 */
function isBareRepost(content: Content, relation: RepostRelation): boolean {
    // A content_inline repost's content is the reposted post's copy, never anything of its own.
    if (relation.content_inline) return true;
    // Media, a poll, a location and the like are the reposter's own.
    if (!BARE_REPOST_MSGTYPES.has(String(content.msgtype)) || hasOwnMedia(content)) return false;
    const text = ownText(content).text.trim();
    if (!text) return true;
    // MSC4501's fallback body: a link to the reposted post and nothing else. A link to anything
    // else is words of the reposter's own, as the feed shows it.
    const link = parsePermalink(text);
    return !!link && link.eventId === relation.event_id && link.roomIdOrAlias === relation.room_id;
}

const BARE_REPOST_MSGTYPES = new Set(["m.text", "m.notice", "m.emote"]);

/**
 * Whether `content` is a plain MSC4501 repost of `eventId`'s post with nothing of the reposter's
 * own, as opposed to a quote post. Networks count quotes separately, so only these count toward a
 * post's reposts.
 */
export function isPureRepostOf(content: Content | undefined, eventId?: string): boolean {
    const relation = content?.[MSC4501_RELATES_TO_KEY] as RepostRelation | undefined;
    if (relation?.rel_type !== MSC4501_REL_TYPE_REPOST || typeof relation.event_id !== "string") return false;
    if (eventId !== undefined && relation.event_id !== eventId) return false;
    return isBareRepost(content!, relation);
}

/**
 * For a plain repost (one with no words or media of the reposter's own), the post it reposted, so
 * reposting it can repost that post instead. undefined for anything else: an ordinary post, a quote
 * post (whose words are the point of reposting it), or a repost without a copy to fall back on.
 */
export function repostedOriginal(content: Content | undefined): RepostedOriginal | undefined {
    const relation = content?.[MSC4501_RELATES_TO_KEY] as RepostRelation | undefined;
    if (relation?.rel_type !== MSC4501_REL_TYPE_REPOST) return undefined;
    if (typeof relation.event_id !== "string" || typeof relation.room_id !== "string") return undefined;
    if (!isBareRepost(content!, relation)) return undefined;
    const copy = relation.content_inline ? withoutWrapperOnlyFields(content) : relation.content;
    if (!copy) return undefined;
    return {
        event_id: relation.event_id,
        room_id: relation.room_id,
        sender: typeof relation.sender === "string" ? relation.sender : "",
        ...(typeof relation.displayname === "string" && relation.displayname
            ? { displayname: relation.displayname }
            : {}),
        ...(Array.isArray(relation.via) ? { via: relation.via } : {}),
        content: copy,
    };
}
