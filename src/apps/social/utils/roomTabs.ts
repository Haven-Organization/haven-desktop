/*
 * Social Overlay - roomTabs
 *
 * What the Posts, Posts & Replies and Media tabs of a profile or group page show (SocialRoomView),
 * and whether each has something unread for its dot.
 *
 * - Posts: the room's top-level posts, leaving out replies cross-posted to it.
 * - Posts & Replies: those, plus the replies in the room: a profile's owner's, or anyone's in a group,
 *   and the cross-posted ones.
 * - Media: the pictures and videos of everything on Posts & Replies in a group, or only the owner's
 *   on a profile. Reposts are left out, as their pictures are someone else's.
 */

import { EventType, M_POLL_START, type MatrixEvent, RelationType, type Room } from "matrix-js-sdk/src/matrix";

import {
    type GalleryItem,
    getGalleryItems,
    getItemsOfMessages,
    isVisual,
} from "../../framework/gallery/galleryContent";
import { isSocialChatMessage } from "./socialChat";
import {
    isSocialPostEventType,
    MSC4501_REL_TYPE_REPLY,
    MSC4501_REL_TYPE_REPOST,
    MSC4501_RELATES_TO_KEY,
} from "./room-classifier";

export type RoomTab = "posts" | "replies" | "media";

/** Whether it's a reply in a post's thread. */
export function isThreadReply(event: MatrixEvent): boolean {
    return event.getWireContent()?.["m.relates_to"]?.rel_type === RelationType.Thread;
}

/** Whether it's a reply made elsewhere, cross-posted here as a post (MSC4501's social reply). Reads the
 *  wire content, as an edit doesn't declare the relation again. */
export function isReplyCrossPost(event: MatrixEvent): boolean {
    return event.getWireContent()?.[MSC4501_RELATES_TO_KEY]?.rel_type === MSC4501_REL_TYPE_REPLY;
}

/** Whether it goes on Posts & Replies only: a reply in a thread, or one cross-posted. */
export function isReply(event: MatrixEvent): boolean {
    return isThreadReply(event) || isReplyCrossPost(event);
}

/** Whether it's something the page lists, a post or a reply, rather than a reaction, an edit or chat. */
export function isListedEvent(room: Room, event: MatrixEvent): boolean {
    if (event.getWireContent()?.["m.relates_to"]?.rel_type === RelationType.Annotation) return false;
    // An edit shows as the post it changes.
    if (event.isRelation(RelationType.Replace)) return false;
    // The room's chat shows in its chat sidebar instead (socialChat.ts).
    if (isSocialChatMessage(room, event)) return false;
    const type = event.getType();
    return (
        isSocialPostEventType(type) ||
        type === "m.room.message" ||
        type === EventType.Sticker ||
        M_POLL_START.matches(type)
    );
}

/** Whether a reply goes on Posts & Replies: anyone's in a group, only the owner's on a profile. */
export function isShownReply(event: MatrixEvent, ownerId: string | undefined): boolean {
    return ownerId === undefined || event.getSender() === ownerId;
}

/**
 * The pictures and videos for the Media tab, newest first.
 *
 * @param events - The room's posts and replies (isListedEvent), in any order.
 * @param ownerId - A profile's owner, whose media alone it shows; undefined for a group.
 */
export function getMediaItems(events: MatrixEvent[], ownerId: string | undefined): GalleryItem[] {
    const own = events
        .filter((event) => ownerId === undefined || event.getSender() === ownerId)
        .filter((event) => event.getContent()?.[MSC4501_RELATES_TO_KEY]?.rel_type !== MSC4501_REL_TYPE_REPOST)
        .sort((a, b) => b.getTs() - a.getTs());
    return own.flatMap((event) => {
        const gallery = getGalleryItems(event);
        return (gallery.length ? gallery : getItemsOfMessages([event])).filter(isVisual);
    });
}

/** Whether someone else's post or reply among them is one the user hasn't read. */
export function hasUnread(room: Room, events: MatrixEvent[], myUserId: string): boolean {
    return events.some((event) => isUnread(room, event, myUserId));
}

/** Whether someone else's `event` is unread by the user. */
export function isUnread(room: Room, event: MatrixEvent, myUserId: string): boolean {
    const id = event.getId();
    return !!id && event.getSender() !== myUserId && !room.hasUserReadEvent(myUserId, id);
}

/**
 * Which of `listed` (newest first) to jump to for the first unread post: the oldest of those
 * that were unread, -1 when none were.
 */
export function firstUnreadIndex(listed: MatrixEvent[], unreadIds: ReadonlySet<string>): number {
    if (unreadIds.size === 0) return -1;
    for (let i = listed.length - 1; i >= 0; i--) {
        if (unreadIds.has(listed[i].getId() ?? "")) return i;
    }
    return -1;
}
