// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from "vitest";
import { type MatrixClient, type MatrixEvent, Room } from "matrix-js-sdk/src/matrix";
import { mkEvent, stubClient } from "test-utils";

import {
    MSC4501_EVENT_POST,
    MSC4501_PROFILE_USER_ID_KEY,
    MSC4501_ROOM_TYPE_GROUP,
    MSC4501_ROOM_TYPE_PROFILE,
} from "./room-classifier";
import {
    SOCIAL_CHAT_KEY,
    SOCIAL_ROOT_POST_LEVEL_KEY,
    belongsInSocialChat,
    canPostAtRoot,
    canTogglePosting,
    isSocialChatMessage,
    keepSocialChatMarkerOnEdit,
    postingModeLevels,
    powerLevelsWithPosting,
    requiredRootPostLevel,
    rootPostLevelForSettings,
    socialPostingMode,
    withPostingMode,
    withSocialChatMarker,
} from "./socialChat";

const ROOM = "!room:example.org";
const OWNER = "@owner:example.org";
const FAN = "@fan:example.org";
const MOD = "@mod:example.org";

let client: MatrixClient;

function state(type: string, content: Record<string, unknown>, sender = OWNER, skey = ""): MatrixEvent {
    return mkEvent({ event: true, type, user: sender, room: ROOM, skey, content });
}

function member(userId: string): MatrixEvent {
    return state("m.room.member", { membership: "join" }, userId, userId);
}

function mkRoom(kind: "profile" | "group", levels?: Record<string, unknown>, roomVersion = "11"): Room {
    const room = new Room(ROOM, client, OWNER);
    const events = [
        state("m.room.create", {
            type: kind === "profile" ? MSC4501_ROOM_TYPE_PROFILE : MSC4501_ROOM_TYPE_GROUP,
            room_version: roomVersion,
        }),
        member(OWNER),
        member(FAN),
        member(MOD),
    ];
    if (kind === "profile") events.push(state(MSC4501_PROFILE_USER_ID_KEY, { user_id: OWNER }));
    if (levels) events.push(state("m.room.power_levels", levels));
    room.currentState.setStateEvents(events);
    return room;
}

let nextId = 0;
function message(
    sender: string,
    content: Record<string, unknown> = {},
    type = "m.room.message",
    room?: Room,
): MatrixEvent {
    const event = mkEvent({
        event: true,
        type,
        user: sender,
        room: ROOM,
        id: `$${++nextId}`,
        content: { msgtype: "m.text", body: "hi", ...content },
    });
    room?.addLiveEvents([event], { addToState: false });
    return event;
}

describe("socialChat", () => {
    beforeEach(() => {
        client = stubClient();
    });

    describe("who may post", () => {
        it("lets only a profile's owner post when the room doesn't say", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 100 } });
            expect(requiredRootPostLevel(room)).toBe(100);
            expect(canPostAtRoot(room, OWNER)).toBe(true);
            expect(canPostAtRoot(room, FAN)).toBe(false);
        });

        it("lets a profile's owner post even below the level, as a bridge may hold it", () => {
            const room = mkRoom("profile", { users: { "@bridge:example.org": 100 } });
            expect(canPostAtRoot(room, OWNER)).toBe(true);
        });

        it("lets the bridges that post for a profile's owner post, at the owner's level", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 99, [MOD]: 99, [FAN]: 50 } });
            expect(requiredRootPostLevel(room)).toBe(99);
            expect(canPostAtRoot(room, MOD)).toBe(true);
            expect(canPostAtRoot(room, FAN)).toBe(false);
        });

        it("keeps a profile owner-only when the owner is at the level everyone starts at", () => {
            const room = mkRoom("profile", { users: { "@bridge:example.org": 100 } });
            expect(requiredRootPostLevel(room)).toBe(100);
            expect(canPostAtRoot(room, FAN)).toBe(false);
        });

        it("lets everyone in a group post when the room doesn't say", () => {
            const room = mkRoom("group", {});
            expect(canPostAtRoot(room, FAN)).toBe(true);
        });

        it("follows the room's own level, and a member set below it can't post", () => {
            const room = mkRoom("group", {
                users_default: 1,
                users: { [OWNER]: 100, [FAN]: 0 },
                events: { [SOCIAL_ROOT_POST_LEVEL_KEY]: 1 },
            });
            expect(canPostAtRoot(room, MOD)).toBe(true);
            expect(canPostAtRoot(room, FAN)).toBe(false);
        });

        it("lets a profile's added posters post", () => {
            const room = mkRoom("profile", {
                users: { [OWNER]: 100, [MOD]: 50 },
                events: { [SOCIAL_ROOT_POST_LEVEL_KEY]: 50 },
            });
            expect(canPostAtRoot(room, MOD)).toBe(true);
            expect(canPostAtRoot(room, FAN)).toBe(false);
        });

        it("counts a room version 12 creator as above every level", () => {
            const room = mkRoom("group", { events: { [SOCIAL_ROOT_POST_LEVEL_KEY]: 1000 } }, "12");
            expect(canPostAtRoot(room, OWNER)).toBe(true);
        });
    });

    describe("what's chat", () => {
        it("puts a message from someone who can't post in the chat", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 100 } });
            expect(isSocialChatMessage(room, message(FAN))).toBe(true);
            expect(isSocialChatMessage(room, message(FAN, {}, MSC4501_EVENT_POST))).toBe(true);
            expect(isSocialChatMessage(room, message(OWNER))).toBe(false);
        });

        it("puts a marked message in the chat, even from the owner", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 100 } });
            expect(isSocialChatMessage(room, message(OWNER, { [SOCIAL_CHAT_KEY]: true }))).toBe(true);
        });

        it("follows the sender's latest edit of the marker", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 100 } });
            const marked = message(OWNER, { [SOCIAL_CHAT_KEY]: true });
            const unmark = message(OWNER, {
                "body": "* hi",
                "m.new_content": { msgtype: "m.text", body: "hi" },
                "m.relates_to": { rel_type: "m.replace", event_id: marked.getId() },
            });
            marked.makeReplaced(unmark);
            expect(isSocialChatMessage(room, marked)).toBe(false);

            const post = message(OWNER);
            const mark = message(OWNER, {
                "body": "* hi",
                "m.new_content": { msgtype: "m.text", body: "hi", [SOCIAL_CHAT_KEY]: true },
                "m.relates_to": { rel_type: "m.replace", event_id: post.getId() },
            });
            post.makeReplaced(mark);
            expect(isSocialChatMessage(room, post)).toBe(true);
        });

        it("keeps a thread reply with its root", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 100 } });
            const post = message(OWNER, {}, "m.room.message", room);
            const chat = message(OWNER, { [SOCIAL_CHAT_KEY]: true }, "m.room.message", room);
            const thread = (rootId: string) => ({ "m.relates_to": { rel_type: "m.thread", event_id: rootId } });

            // A fan's reply to a post is a reply to the post, not chat.
            expect(isSocialChatMessage(room, message(FAN, thread(post.getId()!)))).toBe(false);
            expect(isSocialChatMessage(room, message(OWNER, thread(chat.getId()!)))).toBe(true);
            // A root that isn't loaded is left with the posts.
            expect(isSocialChatMessage(room, message(FAN, thread("$unknown")))).toBe(false);
        });

        it("puts a plain reply to a chat message in the chat", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 100 } });
            const chat = message(FAN, {}, "m.room.message", room);
            const reply = message(OWNER, { "m.relates_to": { "m.in_reply_to": { event_id: chat.getId() } } });
            expect(isSocialChatMessage(room, reply)).toBe(true);
        });

        it("leaves what isn't a message in the chat, and posts out of it", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 100 } });
            expect(belongsInSocialChat(room, member(FAN))).toBe(true);
            expect(belongsInSocialChat(room, message(OWNER))).toBe(false);
            expect(belongsInSocialChat(room, message(FAN))).toBe(true);
        });
    });

    describe("withSocialChatMarker", () => {
        it("marks what's sent from a social room's chat, but not a thread reply", () => {
            const room = mkRoom("group", {});
            expect(withSocialChatMarker(room, { body: "hi" }, true)).toEqual({ body: "hi", [SOCIAL_CHAT_KEY]: true });
            const reply = { "body": "hi", "m.relates_to": { rel_type: "m.thread", event_id: "$root" } };
            expect(withSocialChatMarker(room, reply, true)).toBe(reply);
        });

        it("leaves anything not sent from the chat alone", () => {
            const content = { body: "hi" };
            expect(withSocialChatMarker(mkRoom("group", {}), content, false)).toBe(content);
            expect(withSocialChatMarker(mkRoom("group", {}), content, undefined)).toBe(content);
            expect(withSocialChatMarker(new Room("!plain:example.org", client, OWNER), content, true)).toBe(content);
        });
    });

    describe("keepSocialChatMarkerOnEdit", () => {
        const edit = (): Record<string, unknown> => ({
            "body": "* fixed",
            "m.new_content": { msgtype: "m.text", body: "fixed" },
            "m.relates_to": { rel_type: "m.replace", event_id: "$orig" },
        });
        const message = (content: Record<string, unknown>): MatrixEvent =>
            mkEvent({ event: true, type: "m.room.message", user: OWNER, room: ROOM, content });

        it("keeps a chat message's marker on its edit, in both the edit and its new content", () => {
            const content = edit();
            keepSocialChatMarkerOnEdit(message({ msgtype: "m.text", body: "fxed", [SOCIAL_CHAT_KEY]: true }), content);
            expect(content[SOCIAL_CHAT_KEY]).toBe(true);
            expect((content["m.new_content"] as Record<string, unknown>)[SOCIAL_CHAT_KEY]).toBe(true);
        });

        it("adds nothing to an edit of a message that isn't marked", () => {
            const content = edit();
            keepSocialChatMarkerOnEdit(message({ msgtype: "m.text", body: "fxed" }), content);
            expect(content).toEqual(edit());
        });
    });

    describe("posting choices", () => {
        it("reads a room without a choice as not having made one", () => {
            expect(socialPostingMode(mkRoom("profile"))).toBeUndefined();
            expect(socialPostingMode(mkRoom("group"))).toBeUndefined();
        });

        it("shows the level a room behaves as when it hasn't set one", () => {
            expect(rootPostLevelForSettings(mkRoom("profile", { users: { [OWNER]: 99 } }))).toBe(99);
            expect(rootPostLevelForSettings(mkRoom("group", { users_default: 1 }))).toBe(1);
            const set = mkRoom("group", { events: { [SOCIAL_ROOT_POST_LEVEL_KEY]: 10 } });
            expect(rootPostLevelForSettings(set)).toBe(10);
        });

        it("reads the old closed toggle as members not sending at all", () => {
            expect(socialPostingMode(mkRoom("group", { events_default: 10 }))).toBe("closed");
        });

        it("round-trips each choice through the power levels", () => {
            for (const mode of ["anyone", "trusted", "closed"] as const) {
                const room = mkRoom("group", { users: { [OWNER]: 100 }, ...postingModeLevels(mode) });
                expect(socialPostingMode(room)).toBe(mode);
            }
        });

        it("keeps everything else when making a choice", () => {
            const content = withPostingMode(
                { users: { [OWNER]: 100 }, ban: 50, events: { "m.reaction": 0 } },
                "trusted",
            );
            expect(content).toEqual({
                users: { [OWNER]: 100 },
                ban: 50,
                users_default: 1,
                events_default: 0,
                events: { "m.reaction": 0, [SOCIAL_ROOT_POST_LEVEL_KEY]: 10 },
            });
        });

        it("lets members chat but not post when only trusted members post", () => {
            const room = mkRoom("group", { users: { [OWNER]: 100, [MOD]: 10 }, ...postingModeLevels("trusted") });
            expect(canPostAtRoot(room, FAN)).toBe(false);
            expect(canPostAtRoot(room, MOD)).toBe(true);
        });
    });

    describe("blocking and allowing posting", () => {
        it("blocks a group member by dropping them to 0, and allows them back to the default", () => {
            const room = mkRoom("group", { users: { [OWNER]: 100 }, ...postingModeLevels("anyone") });
            const blocked = powerLevelsWithPosting(room, FAN, false);
            expect((blocked.users as Record<string, number>)[FAN]).toBe(0);

            room.currentState.setStateEvents([state("m.room.power_levels", blocked)]);
            expect(canPostAtRoot(room, FAN)).toBe(false);
            const allowed = powerLevelsWithPosting(room, FAN, true);
            expect(allowed.users).toEqual({ [OWNER]: 100 });
        });

        it("makes the room's choice explicit before blocking in a group that never made one", () => {
            const room = mkRoom("group", { users: { [OWNER]: 100 } });
            const blocked = powerLevelsWithPosting(room, FAN, false);
            expect(blocked.users_default).toBe(1);
            expect((blocked.events as Record<string, number>)[SOCIAL_ROOT_POST_LEVEL_KEY]).toBe(1);
            expect((blocked.users as Record<string, number>)[FAN]).toBe(0);
        });

        it("trusts a member by raising them to the posting level when only trusted members post", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 100 }, ...postingModeLevels("trusted") });
            const allowed = powerLevelsWithPosting(room, FAN, true);
            expect((allowed.users as Record<string, number>)[FAN]).toBe(10);

            room.currentState.setStateEvents([state("m.room.power_levels", allowed)]);
            expect(canPostAtRoot(room, FAN)).toBe(true);
            expect(powerLevelsWithPosting(room, FAN, false).users).toEqual({ [OWNER]: 100 });
        });

        it("isn't offered for the owner or for moderators above the posting level", () => {
            const room = mkRoom("profile", { users: { [OWNER]: 100, [MOD]: 50 }, ...postingModeLevels("trusted") });
            expect(canTogglePosting(room, OWNER)).toBe(false);
            expect(canTogglePosting(room, MOD)).toBe(false);
            expect(canTogglePosting(room, FAN)).toBe(true);
        });

        it("isn't offered for a room version 12 creator", () => {
            const room = mkRoom("group", postingModeLevels("anyone"), "12");
            expect(canTogglePosting(room, OWNER)).toBe(false);
        });
    });
});
