// @vitest-environment happy-dom
// Haven: the "Post to" picker with another account's rooms, which are listed by a client that has
// never synced (otherRooms.ts): drawing them must not need anything a sync gives.
import React from "react";
import { expect, it, vi } from "vitest";
import { render, screen } from "test-utils-rtl";
import { MatrixEvent, Room, createClient } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { stubClient } from "test-utils";

import DMRoomMap from "../../../../element-web/apps/web/src/utils/DMRoomMap";
import { MSC4501_ROOM_TYPE_GROUP } from "../utils/room-classifier";

const OTHER = "@other:example.org";
const rooms = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock("../utils/postTarget", () => ({ usePostableRooms: () => rooms.list }));

import { RoomPickerModal } from "./RoomPickerModal";

it("lists another account's rooms, though its client hasn't synced", async () => {
    const primary = stubClient();
    DMRoomMap.makeShared(primary);
    const other = createClient({ baseUrl: "https://example.org", userId: OTHER, accessToken: "t" });
    const room = new Room("!group:example.org", other, OTHER);
    room.currentState.setStateEvents(
        (
            [
                ["m.room.create", { type: MSC4501_ROOM_TYPE_GROUP }],
                ["m.room.name", { name: "Their group" }],
            ] as const
        ).map(
            ([type, content]) =>
                new MatrixEvent({
                    type,
                    content,
                    state_key: "",
                    sender: OTHER,
                    room_id: room.roomId,
                    event_id: `$${type}`,
                }),
        ),
    );
    room.updateMyMembership(KnownMembership.Join);
    room.recalculate();
    rooms.list = [room];

    const onFinished = vi.fn();
    render(<RoomPickerModal client={primary} account={OTHER} onFinished={onFinished} />);
    (await screen.findByText("Their group")).click();
    expect(onFinished).toHaveBeenCalledWith("!group:example.org");
});
