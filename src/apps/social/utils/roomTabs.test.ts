// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";

import {
    firstUnreadIndex,
    getMediaItems,
    hasUnread,
    isListedEvent,
    isReply,
    isReplyCrossPost,
    isShownReply,
    isThreadReply,
} from "./roomTabs";
import { MSC4501_REL_TYPE_REPLY, MSC4501_REL_TYPE_REPOST, MSC4501_RELATES_TO_KEY } from "./room-classifier";

const owner = "@owner:example.org";
const other = "@other:example.org";
let n = 0;

function message(sender: string, content: Record<string, unknown>, ts = ++n): MatrixEvent {
    return new MatrixEvent({
        type: "m.room.message",
        event_id: `$e${++n}`,
        room_id: "!room:example.org",
        sender,
        origin_server_ts: ts,
        content,
    });
}
const text = (sender: string, extra: Record<string, unknown> = {}): MatrixEvent =>
    message(sender, { msgtype: "m.text", body: "hi", ...extra });
const image = (sender: string, ts?: number, extra: Record<string, unknown> = {}): MatrixEvent =>
    message(sender, { msgtype: "m.image", body: "a.png", url: "mxc://example.org/a", ...extra }, ts);
const inThread = { "m.relates_to": { rel_type: "m.thread", event_id: "$root" } };
const room = { currentState: { getStateEvents: () => null }, getType: () => undefined } as unknown as Room;

describe("roomTabs", () => {
    it("tells replies from posts, and leaves out reactions and edits", () => {
        expect(isThreadReply(text(owner, inThread))).toBe(true);
        expect(isThreadReply(text(owner))).toBe(false);
        expect(isListedEvent(room, text(owner))).toBe(true);
        const edit = text(owner, { "m.relates_to": { rel_type: "m.replace", event_id: "$x" } });
        expect(isListedEvent(room, edit)).toBe(false);
        const reaction = new MatrixEvent({
            type: "m.reaction",
            sender: other,
            content: { "m.relates_to": { rel_type: "m.annotation", event_id: "$x", key: "👍" } },
        });
        expect(isListedEvent(room, reaction)).toBe(false);
    });

    it("counts a cross-posted reply as a reply, not a post", () => {
        const crossPost = text(owner, { [MSC4501_RELATES_TO_KEY]: { rel_type: MSC4501_REL_TYPE_REPLY } });
        const repost = text(owner, { [MSC4501_RELATES_TO_KEY]: { rel_type: MSC4501_REL_TYPE_REPOST } });
        expect(isReplyCrossPost(crossPost)).toBe(true);
        expect(isReply(crossPost)).toBe(true);
        expect(isReply(text(owner, inThread))).toBe(true);
        expect(isReply(repost)).toBe(false);
        expect(isReply(text(owner))).toBe(false);
    });

    it("shows only the owner's replies on a profile, and anyone's in a group", () => {
        expect(isShownReply(text(owner, inThread), owner)).toBe(true);
        expect(isShownReply(text(other, inThread), owner)).toBe(false);
        expect(isShownReply(text(other, inThread), undefined)).toBe(true);
        // A profile whose owner isn't known yet shows none.
        expect(isShownReply(text(owner, inThread), "")).toBe(false);
    });

    it("lists the pictures and videos newest first, without other people's or reposts", () => {
        const older = image(owner, 1);
        const newer = image(owner, 5, { msgtype: "m.video", info: { mimetype: "video/mp4" } });
        const someoneElses = image(other, 9);
        const repost = image(owner, 7, { [MSC4501_RELATES_TO_KEY]: { rel_type: MSC4501_REL_TYPE_REPOST } });
        const items = getMediaItems([older, text(owner), newer, someoneElses, repost], owner);
        expect(items.map((item) => [item.event.getId(), item.kind])).toEqual([
            [newer.getId(), "video"],
            [older.getId(), "image"],
        ]);
        expect(getMediaItems([older, someoneElses], undefined)).toHaveLength(2);
    });

    it("lists each picture of a gallery", () => {
        const gallery = message(owner, {
            msgtype: "m.gallery",
            body: "",
            itemtypes: [
                { itemtype: "m.image", body: "1.png", url: "mxc://example.org/1" },
                { itemtype: "m.file", body: "notes.txt", url: "mxc://example.org/2" },
                { itemtype: "m.image", body: "3.png", url: "mxc://example.org/3" },
            ],
        });
        expect(getMediaItems([gallery], owner).map((item) => item.event.getContent().body)).toEqual(["1.png", "3.png"]);
    });

    it("counts only other people's posts the user hasn't read", () => {
        const read = text(other);
        const unread = text(other);
        const mine = text("@me:example.org");
        const readRoom = {
            hasUserReadEvent: (_user: string, id: string) => id !== unread.getId(),
        } as unknown as Room;
        expect(hasUnread(readRoom, [read, mine], "@me:example.org")).toBe(false);
        expect(hasUnread(readRoom, [read, unread], "@me:example.org")).toBe(true);
        const allRead = { hasUserReadEvent: () => false } as unknown as Room;
        expect(hasUnread(allRead, [mine], "@me:example.org")).toBe(false);
    });

    it("jumps to the oldest post that was unread, newest first, of those still listed", () => {
        const [newest, middle, oldest] = [text(other), text(other), text(other)];
        const listed = [newest, middle, oldest];
        expect(firstUnreadIndex(listed, new Set([newest.getId()!, middle.getId()!]))).toBe(1);
        // A hidden repost that was unread isn't jumped to.
        expect(firstUnreadIndex([newest, oldest], new Set([middle.getId()!]))).toBe(-1);
        expect(firstUnreadIndex(listed, new Set())).toBe(-1);
    });
});
