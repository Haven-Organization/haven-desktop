// @vitest-environment happy-dom

/*
 * Haven: checks the matrix-js-sdk patch (patches/matrix-js-sdk@45.4.0.patch, src/models/thread.ts)
 * that stops a thread replaying the edits it held back before sync was running as new events. An
 * old edit that mentioned the user had notified on every load.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    FeatureSupport,
    type IRoomTimelineData,
    type MatrixClient,
    type MatrixEvent,
    Room,
    RoomEvent,
    SyncState,
    Thread,
} from "matrix-js-sdk/src/matrix";
import { waitFor } from "test-utils-rtl";

import { mkEvent, mkMessage, stubClient } from "../../test/test-utils";
import { makeThreadEvent } from "../../test/test-utils/threads";

const ROOM_ID = "!room:example.org";
const ALICE = "@alice:example.org";

describe("thread replay liveness (Haven SDK patch)", () => {
    let client: MatrixClient;
    let room: Room;

    beforeEach(() => {
        client = stubClient();
        Thread.setServerSideSupport(FeatureSupport.Stable);
        room = new Room(ROOM_ID, client, client.getSafeUserId());
    });

    afterEach(() => {
        Thread.setServerSideSupport(FeatureSupport.None);
    });

    /** Whether the edit was reported as a new (live) event when the thread replayed it. */
    async function replayLiveness(syncState: SyncState): Promise<boolean | undefined> {
        vi.mocked(client.getSyncState).mockReturnValue(syncState);
        const root = mkMessage({ event: true, room: ROOM_ID, user: ALICE, msg: "root", ts: 1 });
        const reply = makeThreadEvent({
            event: true,
            room: ROOM_ID,
            user: ALICE,
            msg: "reply",
            ts: 2,
            rootEventId: root.getId()!,
            replyToEventId: root.getId()!,
        });
        const edit = mkEvent({
            event: true,
            type: "m.room.message",
            room: ROOM_ID,
            user: ALICE,
            ts: 3,
            content: {
                "body": "* reply, edited",
                "msgtype": "m.text",
                "m.new_content": { body: "reply, edited", msgtype: "m.text" },
                "m.relates_to": { rel_type: "m.replace", event_id: reply.getId()! },
            },
        });

        // These events aren't in the room's own timeline, so tell it they all belong to this thread.
        vi.spyOn(room, "eventShouldLiveIn").mockReturnValue({
            shouldLiveInRoom: false,
            shouldLiveInThread: true,
            threadId: root.getId()!,
        });
        const thread = room.createThread(root.getId()!, root, [reply], true);
        let liveness: boolean | undefined;
        thread.timelineSet.on(
            RoomEvent.Timeline,
            (ev: MatrixEvent, _r: Room | undefined, _s: boolean | undefined, _rm: boolean, data: IRoomTimelineData) => {
                if (ev === edit) liveness = data.liveEvent;
            },
        );
        // Held back: the thread hasn't fetched its first page yet.
        expect(thread.initialEventsFetched).toBe(false);
        thread.addEvent(edit, false);

        await waitFor(() => expect(thread.initialEventsFetched).toBe(true));
        return liveness;
    }

    it("doesn't report an edit held back before sync was running as new", async () => {
        expect(await replayLiveness(SyncState.Prepared)).toBe(false);
    });

    it("still reports an edit that arrived while syncing as new", async () => {
        expect(await replayLiveness(SyncState.Syncing)).toBe(true);
    });
});
