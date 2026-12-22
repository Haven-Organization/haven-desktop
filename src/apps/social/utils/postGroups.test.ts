/*
 * Social Overlay - postGroups tests
 */

// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from "vitest";
import { MatrixEvent } from "matrix-js-sdk/src/matrix";
import { act, renderHook } from "test-utils-rtl";

import { setMediaGroupExpanded } from "../../framework/gallery/mediaGroups";
import { findPostGroups, usePostGroups } from "./postGroups";
import { MSC4501_RELATES_TO_KEY } from "./room-classifier";

function post(n: number, { room = "!r", ...content }: Record<string, unknown> = {}): MatrixEvent {
    return new MatrixEvent({
        type: "m.room.message",
        event_id: `$${n}`,
        room_id: room as string,
        sender: "@a:x",
        origin_server_ts: n * 1000,
        content: { msgtype: "m.image", body: `${n}.png`, url: `mxc://x/${n}`, ...content },
    });
}

const ids = (events: MatrixEvent[]): (string | undefined)[] => events.map((event) => event.getId());

describe("findPostGroups", () => {
    it("groups pictures in a row, oldest first", () => {
        expect(findPostGroups([post(3), post(2), post(1)]).map(ids)).toEqual([["$1", "$2", "$3"]]);
    });

    it("doesn't group across another post of the room", () => {
        const text = post(2, { msgtype: "m.text", url: undefined });
        expect(findPostGroups([post(3), text, post(1)])).toEqual([]);
    });

    it("looks past other rooms' posts, without mixing them", () => {
        const posts = [post(4), post(3, { room: "!s" }), post(2), post(1, { room: "!s" })];
        expect(findPostGroups(posts).map(ids)).toEqual([
            ["$2", "$4"],
            ["$1", "$3"],
        ]);
    });

    it("leaves out reposts", () => {
        expect(findPostGroups([post(2, { [MSC4501_RELATES_TO_KEY]: { event_id: "$x" } }), post(1)])).toEqual([]);
    });
});

describe("usePostGroups", () => {
    const posts = [5, 2, 1].map((n) => ({ event: post(n, n === 5 ? { msgtype: "m.text", url: undefined } : {}) }));
    afterEach(() =>
        setMediaGroupExpanded(
            posts.map(({ event }) => event),
            false,
        ),
    );

    it("shows the oldest for them all, until it's expanded", () => {
        const { result } = renderHook(() => usePostGroups(posts));
        expect(ids(result.current[0].map(({ event }) => event))).toEqual(["$5", "$1"]);

        const group = result.current[1].get("$1")!;
        expect(group.expanded).toBe(false);
        act(() => group.onToggle!());
        expect(result.current[0]).toHaveLength(3);
        expect(result.current[1].get("$1")!.expanded).toBe(true);
    });
});
