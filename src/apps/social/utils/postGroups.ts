/*
 * Social Overlay - postGroups
 *
 * Pictures and videos someone posted one after another, without captions, show as one post with a
 * gallery (framework/gallery/mediaGroups.ts has the same for chat). It's the oldest of them, with
 * its own reactions and replies.
 */

import { useCallback, useMemo, useReducer, useRef } from "react";
import { type MatrixEvent, RelationType, type Room } from "matrix-js-sdk/src/matrix";

import {
    canGroupMedia,
    isGroupableMedia,
    isMediaGroupExpanded,
    setMediaGroupExpanded,
} from "../../framework/gallery/mediaGroups";
import { hasPostBodyOverrideField } from "./postBody";
import { MSC4501_RELATES_TO_KEY } from "./room-classifier";
import { isSocialChatMessage } from "./socialChat";
import { gatherRoomEvents } from "./thread-relations";

export interface PostGroup {
    /** The posts, oldest first. */
    events: MatrixEvent[];
    /** Whether they show as separate posts, with only a link to show them together again. */
    expanded: boolean;
    /** Switches between the two. Left out where a group can't be expanded. */
    onToggle?: () => void;
}

const OPTIONS = { byMimetype: true };

/** Whether a post is only a picture or video: also not a repost or a reply to another room's post. */
function isGroupablePost(event: MatrixEvent): boolean {
    const content = event.getContent();
    return !content[MSC4501_RELATES_TO_KEY] && !hasPostBodyOverrideField(content) && isGroupableMedia(event, OPTIONS);
}

/** The groups among `posts` (newest first, and possibly of several rooms), each oldest first. */
export function findPostGroups(posts: MatrixEvent[]): MatrixEvent[][] {
    const groups: MatrixEvent[][] = [];
    // The posts of each room that the next, older one may belong with.
    const current = new Map<string | undefined, MatrixEvent[]>();
    for (const event of posts) {
        // A deleted post doesn't show, so it doesn't come between two others.
        if (event.isRedacted()) continue;
        const roomId = event.getRoomId();
        const group = current.get(roomId);
        if (!isGroupablePost(event)) {
            current.delete(roomId);
        } else if (group && canGroupMedia(event, group[0], OPTIONS)) {
            if (group.length === 1) groups.push(group);
            group.unshift(event);
        } else {
            current.set(roomId, [event]);
        }
    }
    return groups;
}

/**
 * Puts the posts that belong together into groups.
 *
 * @param posts - Newest first.
 * @returns the posts to show, and the group of each that stands for one, by its ID.
 */
export function usePostGroups<T extends { event: MatrixEvent }>(posts: T[]): [T[], Map<string, PostGroup>] {
    const [toggles, update] = useReducer((n: number) => n + 1, 0);
    // The same group each time, so that a tile only renders again when its group changed.
    const known = useRef(new Map<string, PostGroup>());
    const toggle = useCallback((events: MatrixEvent[]) => {
        setMediaGroupExpanded(events, !isMediaGroupExpanded(events));
        update();
    }, []);

    return useMemo(() => {
        const groups = new Map<string, PostGroup>();
        const next = new Map<string, PostGroup>();
        const hidden = new Set<MatrixEvent>();
        for (const events of findPostGroups(posts.map(({ event }) => event))) {
            const expanded = isMediaGroupExpanded(events);
            const key = `${expanded} ${events.map((event) => event.getId()).join()}`;
            const group = known.current.get(key) ?? { events, expanded, onToggle: () => toggle(events) };
            next.set(key, group);
            groups.set(events[0].getId()!, group);
            if (!expanded) events.slice(1).forEach((event) => hidden.add(event));
        }
        known.current = next;
        return [hidden.size ? posts.filter(({ event }) => !hidden.has(event)) : posts, groups];
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [posts, toggles, toggle]);
}

/** The group an opened post stands for, unless the user has it expanded. */
export function groupOfPost(room: Room, post: MatrixEvent): PostGroup | undefined {
    if (!isGroupablePost(post)) return undefined;
    const posts = gatherRoomEvents(room)
        .map((event, index) => ({ event, index }))
        .filter(({ event }) => {
            const relType = event.getWireContent()["m.relates_to"]?.rel_type;
            return (
                !event.isState() &&
                event.getType() !== "m.reaction" &&
                event.getType() !== "m.room.redaction" &&
                relType !== RelationType.Replace &&
                relType !== RelationType.Annotation &&
                relType !== "m.thread" &&
                !isSocialChatMessage(room, event)
            );
        })
        .sort((a, b) => b.event.getTs() - a.event.getTs() || b.index - a.index)
        .map(({ event }) => event);
    const events = findPostGroups(posts).find((group) => group[0].getId() === post.getId());
    return events && !isMediaGroupExpanded(events) ? { events, expanded: false } : undefined;
}
