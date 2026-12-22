/*
 * Social Overlay - posts and chat in profile and group rooms
 *
 * A profile or group room holds two timelines: its posts, shown on its page and in the Feed, and a
 * chat, shown in the chat sidebar (see SocialRoomBar). Haven decides which a message belongs to,
 * as no server enforces it:
 *
 * - Who may post at the top level is a power level, under a key in m.room.power_levels' `events`
 *   that's never sent as a real event (SOCIAL_ROOT_POST_LEVEL_KEY), so servers never check it and
 *   replies work whatever event type they use. Without the key, a profile's owner posts along with
 *   anyone at their level (up to 100), such as the bridges that post for them, and a group's
 *   members all do. A profile's owner can always post, as a bridge may hold the room's top power
 *   level rather than them.
 * - A message marked SOCIAL_CHAT_KEY (in its latest edit, if edited) is chat, so the people who
 *   may post can chat too. Only the chat sidebar's composer marks what it sends
 *   (withSocialChatMarker); anything sent from the room view, or forwarded, is judged like any
 *   other message.
 * - A message from someone who may not post is chat. A thread reply belongs wherever its thread's
 *   root does, and a plain reply to a chat message is chat.
 *
 * Everything is judged on the room's current state, so changing who may post re-sorts what's
 * already there.
 */

import { EventType, M_POLL_START, type MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";
import { shouldUseHydraForRoomVersion } from "matrix-js-sdk/src/utils/roomVersion";

import { getProfileOwnerUserId, isProfileRoom, isSocialPostEventType, isSocialRoom } from "./room-classifier";

/** The power level needed to post at the top level of a profile or group's timeline. */
export const SOCIAL_ROOT_POST_LEVEL_KEY = "software.haven.social.root_post";
/** Set to true on a message sent to a profile or group's chat rather than its timeline. */
export const SOCIAL_CHAT_KEY = "software.haven.social.chat";

/** Who may post in a profile without a level of its own, at most: its admins. */
export const PROFILE_ROOT_POST_LEVEL = 100;
/** Members start at this level in a room with a posting choice, so blocking someone is setting them to 0. */
export const SOCIAL_USERS_DEFAULT = 1;
/** The level of a member trusted to post where only trusted members may (the member list's "Trusted"). */
export const SOCIAL_TRUSTED_LEVEL = 10;

/**
 * Who may post in a profile or group, as offered when creating one and in its settings:
 * - "anyone": every member posts.
 * - "trusted": only the owner (of a profile) and trusted members post; everyone else chats.
 * - "closed": only they can send anything at all. Servers enforce this one, as it's the level
 *   needed to send any message, so replies are blocked too.
 */
export type SocialPostingMode = "anyone" | "trusted" | "closed";

/** How deep a chain of replies is followed to find whether it's chat. */
const MAX_REPLY_DEPTH = 5;

interface PowerLevelsContent {
    events?: Record<string, unknown>;
    users?: Record<string, unknown>;
    users_default?: unknown;
    events_default?: unknown;
}

function powerLevels(room: Room): PowerLevelsContent {
    return (room.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent() ?? {}) as PowerLevelsContent;
}

function safeInteger(value: unknown): number | undefined {
    return Number.isSafeInteger(value) ? (value as number) : undefined;
}

/** Whether the room says who may post, rather than leaving it to the default. */
export function hasRootPostLevel(room: Room): boolean {
    return safeInteger(powerLevels(room).events?.[SOCIAL_ROOT_POST_LEVEL_KEY]) !== undefined;
}

/** The power level needed to post at the top level: the room's own, or the default for its kind. */
export function requiredRootPostLevel(room: Room): number {
    const level = safeInteger(powerLevels(room).events?.[SOCIAL_ROOT_POST_LEVEL_KEY]);
    if (level !== undefined) return level;
    if (!isProfileRoom(room)) return Number.NEGATIVE_INFINITY;
    // The owner's level, so the bridges that post for them (which share it) post too. Never below
    // the level members start at, which would let everyone post.
    const owner = getProfileOwnerUserId(room);
    const usersDefault = safeInteger(powerLevels(room).users_default) ?? 0;
    const ownerLevel = owner ? userPowerLevel(room, owner) : PROFILE_ROOT_POST_LEVEL;
    return ownerLevel > usersDefault ? Math.min(ownerLevel, PROFILE_ROOT_POST_LEVEL) : PROFILE_ROOT_POST_LEVEL;
}

/** Whether `userId` is a creator of a room whose version (12 and later) puts its creators above all levels. */
function isPrivilegedCreator(room: Room, userId: string): boolean {
    const create = room.currentState.getStateEvents(EventType.RoomCreate, "");
    if (!create) return false;
    const { room_version: version, additional_creators: additional } = create.getContent();
    if (!shouldUseHydraForRoomVersion(version ?? "1")) return false;
    return create.getSender() === userId || (Array.isArray(additional) && additional.includes(userId));
}

/**
 * Whether a user's level lets them send events of `type`. The SDK treats someone whose membership
 * hasn't loaded as level 0, so their level is read from the room's power levels here.
 */
export function mayUserSend(room: Room, type: string, userId: string): boolean {
    if (room.getMember(userId)) return room.currentState.maySendEvent(type, userId);
    const levels = powerLevels(room);
    const required = safeInteger(levels.events?.[type]) ?? safeInteger(levels.events_default) ?? 0;
    return userPowerLevel(room, userId) >= required;
}

/** A user's power level in the room, including one who isn't a member (any more). */
export function userPowerLevel(room: Room, userId: string): number {
    // A room version 12 creator comes out as Infinity here.
    const member = room.getMember(userId);
    if (member) return member.powerLevel;
    if (isPrivilegedCreator(room, userId)) return Infinity;
    const levels = powerLevels(room);
    return safeInteger(levels.users?.[userId]) ?? safeInteger(levels.users_default) ?? 0;
}

/** Whether `userId` may post at the top level of the room's timeline. */
export function canPostAtRoot(room: Room, userId: string): boolean {
    if (!isSocialRoom(room)) return true;
    if (getProfileOwnerUserId(room) === userId) return true;
    return userPowerLevel(room, userId) >= requiredRootPostLevel(room);
}

/** The kinds of message that can be a post. */
function isMessageEvent(event: MatrixEvent): boolean {
    const type = event.getType();
    return (
        type === EventType.RoomMessage ||
        type === EventType.Sticker ||
        isSocialPostEventType(type) ||
        M_POLL_START.matches(type)
    );
}

interface Relation {
    "rel_type"?: string;
    "event_id"?: string;
    "m.in_reply_to"?: { event_id?: string };
}

function relationOf(event: MatrixEvent): Relation | undefined {
    // The wire content: an edit's replacement content carries no relation.
    return event.getWireContent()?.["m.relates_to"] as Relation | undefined;
}

function findEvent(room: Room, eventId: string): MatrixEvent | undefined {
    return room.findEventById(eventId) ?? room.getThread(eventId)?.rootEvent ?? undefined;
}

/**
 * Whether a message in a profile or group room belongs to its chat rather than its timeline. False
 * for anything that isn't a message (state, reactions, edits) and for any room that isn't one.
 */
export function isSocialChatMessage(room: Room, event: MatrixEvent, depth = 0): boolean {
    if (!isSocialRoom(room) || !isMessageEvent(event)) return false;
    const relation = relationOf(event);

    // A thread reply belongs wherever its root does. One whose root can't be found is left with
    // the posts, as before.
    if (relation?.rel_type === "m.thread") {
        const root = relation.event_id ? findEvent(room, relation.event_id) : undefined;
        return !!root && depth < MAX_REPLY_DEPTH && isSocialChatMessage(room, root, depth + 1);
    }

    // The latest edit's content, so the sender can move a message between the chat and the
    // timeline by editing the marker in or out (the SDK only applies the sender's own edits).
    if (event.getContent()?.[SOCIAL_CHAT_KEY] === true) return true;
    const sender = event.getSender();
    if (!sender || !canPostAtRoot(room, sender)) return true;

    // A plain reply to a chat message, e.g. from a client that doesn't mark chat, is chat too.
    const repliedTo = relation?.["m.in_reply_to"]?.event_id;
    if (repliedTo && depth < MAX_REPLY_DEPTH) {
        const original = findEvent(room, repliedTo);
        if (original && isSocialChatMessage(room, original, depth + 1)) return true;
    }
    return false;
}

/** Whether an event belongs in a profile or group's chat: anything that isn't a post or a reply to one. */
export function belongsInSocialChat(room: Room, event: MatrixEvent): boolean {
    if (!isSocialRoom(room)) return true;
    if (!isMessageEvent(event)) return true;
    return isSocialChatMessage(room, event);
}

/**
 * `content` marked as chat when it's sent from a profile or group's chat sidebar (`fromChat`, the
 * room context's `socialChat`). Thread replies are left alone: they belong wherever their thread's
 * root does.
 */
export function withSocialChatMarker<T extends object>(
    room: Room | null | undefined,
    content: T,
    fromChat: boolean | undefined,
): T {
    if (!fromChat || !room || !isSocialRoom(room)) return content;
    const relation = (content as { "m.relates_to"?: Relation })["m.relates_to"];
    if (relation?.rel_type === "m.thread") return content;
    return { ...content, [SOCIAL_CHAT_KEY]: true };
}

/**
 * Marks an edit as chat when the message it edits is marked, so editing a chat message keeps it in
 * the chat (an edit's m.new_content replaces the whole content, marker included). Set on both
 * m.new_content and the edit's own content, as bridges and other clients may read either.
 */
export function keepSocialChatMarkerOnEdit(editedEvent: MatrixEvent, edit: object): void {
    if (editedEvent.getContent()?.[SOCIAL_CHAT_KEY] !== true) return;
    const content = edit as Record<string, unknown>;
    content[SOCIAL_CHAT_KEY] = true;
    const newContent = content["m.new_content"];
    if (newContent && typeof newContent === "object") (newContent as Record<string, unknown>)[SOCIAL_CHAT_KEY] = true;
}

/**
 * The room's posting choice, read from its power levels. Undefined when the room hasn't made one
 * (no SOCIAL_ROOT_POST_LEVEL_KEY), unless members can't send at all, which servers enforce anyway.
 */
export function socialPostingMode(room: Room): SocialPostingMode | undefined {
    const levels = powerLevels(room);
    const usersDefault = safeInteger(levels.users_default) ?? 0;
    if ((safeInteger(levels.events_default) ?? 0) > usersDefault) return "closed";
    if (!hasRootPostLevel(room)) return undefined;
    return requiredRootPostLevel(room) > usersDefault ? "trusted" : "anyone";
}

/** The posting choice closest to how a room behaves, made or not. */
function effectivePostingMode(room: Room): SocialPostingMode {
    const usersDefault = safeInteger(powerLevels(room).users_default) ?? 0;
    return socialPostingMode(room) ?? (requiredRootPostLevel(room) > usersDefault ? "trusted" : "anyone");
}

/**
 * The level that posting takes, as a power level to show and edit in Roles & Permissions: the
 * room's own, or what it behaves as without one (everyone, in a group).
 */
export function rootPostLevelForSettings(room: Room): number {
    const level = requiredRootPostLevel(room);
    return Number.isFinite(level) ? level : (safeInteger(powerLevels(room).users_default) ?? 0);
}

/** The power levels that make a posting choice, for a new room. */
export function postingModeLevels(mode: SocialPostingMode): {
    users_default: number;
    events_default: number;
    events: Record<string, number>;
} {
    return {
        users_default: SOCIAL_USERS_DEFAULT,
        events_default: mode === "closed" ? SOCIAL_TRUSTED_LEVEL : 0,
        events: { [SOCIAL_ROOT_POST_LEVEL_KEY]: mode === "anyone" ? SOCIAL_USERS_DEFAULT : SOCIAL_TRUSTED_LEVEL },
    };
}

/** A room's power levels content with a posting choice made, keeping everything else. */
export function withPostingMode<T extends Record<string, unknown>>(content: T, mode: SocialPostingMode): T {
    const levels = postingModeLevels(mode);
    return {
        ...content,
        users_default: levels.users_default,
        events_default: levels.events_default,
        events: { ...(content.events as Record<string, unknown> | undefined), ...levels.events },
    };
}

/**
 * Whether a member's posting is theirs to toggle (PostingToggleButton): only for members at or
 * below the level that posting takes, so a moderator isn't demoted by it, and never the owner.
 */
export function canTogglePosting(room: Room, userId: string): boolean {
    if (!isSocialRoom(room) || getProfileOwnerUserId(room) === userId) return false;
    const levels = powerLevels(room);
    const usersDefault = safeInteger(levels.users_default) ?? 0;
    const required = hasRootPostLevel(room) ? requiredRootPostLevel(room) : SOCIAL_USERS_DEFAULT;
    return userPowerLevel(room, userId) <= Math.max(required, usersDefault, SOCIAL_TRUSTED_LEVEL);
}

/**
 * The room's power levels content changed so `userId` can post (`allow`) or can't. A room that
 * hasn't made a posting choice gets one first, its current behavior, as blocking needs members
 * to start above 0. A member goes back to the default level wherever that does it.
 */
export function powerLevelsWithPosting(room: Room, userId: string, allow: boolean): Record<string, unknown> {
    let content = { ...(room.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent() ?? {}) };
    if (!hasRootPostLevel(room)) content = withPostingMode(content, effectivePostingMode(room));
    const usersDefault = safeInteger(content.users_default) ?? 0;
    const required = safeInteger((content.events as Record<string, unknown>)[SOCIAL_ROOT_POST_LEVEL_KEY]) ?? 0;
    let level: number | null;
    if (allow) level = required <= usersDefault ? null : required;
    else level = usersDefault < required ? null : Math.max(0, required - 1);

    const users = { ...(content.users as Record<string, unknown> | undefined) };
    if (level === null) delete users[userId];
    else users[userId] = level;
    return { ...content, users };
}
