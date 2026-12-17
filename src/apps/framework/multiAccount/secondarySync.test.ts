// @vitest-environment happy-dom
// Haven: multiple accounts - what Secondary Sync asks the server for.
import { describe, expect, it, vi } from "vitest";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { SlidingSync } from "matrix-js-sdk/src/sliding-sync";

import { keepRoomSubscriptions } from "./secondarySync";

describe("keepRoomSubscriptions", () => {
    it("names the rooms in every request, not only the first", async () => {
        const asked: string[][] = [];
        let slidingSync: SlidingSync | undefined = undefined;
        const client = {
            slidingSync: vi.fn(async (req: { room_subscriptions?: object }) => {
                asked.push(Object.keys(req.room_subscriptions ?? {}));
                if (asked.length === 2) slidingSync!.modifyRoomSubscriptions(new Set(["!b:example.org"]));
                if (asked.length === 4) slidingSync!.stop();
                return { pos: String(asked.length), rooms: {}, lists: {}, extensions: {} };
            }),
        } as unknown as MatrixClient;
        slidingSync = new SlidingSync("", new Map(), { timeline_limit: 1 }, client, 1);
        keepRoomSubscriptions(slidingSync);
        slidingSync.modifyRoomSubscriptions(new Set(["!a:example.org", "!b:example.org"]));
        await slidingSync.start();

        const both = ["!a:example.org", "!b:example.org"];
        expect(asked).toEqual([both, both, ["!b:example.org"], ["!b:example.org"]]);
    });
});
