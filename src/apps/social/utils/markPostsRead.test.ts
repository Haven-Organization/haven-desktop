// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
    type MatrixClient,
    MatrixEvent,
    NotificationCountType,
    ReceiptType,
    type Room,
} from "matrix-js-sdk/src/matrix";

vi.mock("../../../../element-web/apps/web/src/utils/notifications", () => ({
    setMarkedUnreadState: vi.fn(async () => {}),
}));

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { setMarkedUnreadState } from "../../../../element-web/apps/web/src/utils/notifications";
import { markPostsRead } from "./markPostsRead";

describe("markPostsRead", () => {
    it("sends a threaded receipt on the latest top-level event, leaving threads alone", async () => {
        vi.spyOn(SettingsStore, "getValue").mockReturnValue(true);
        const post = new MatrixEvent({ type: "m.room.message", event_id: "$post", room_id: "!r:example.org" });
        const reply = new MatrixEvent({ type: "m.room.message", event_id: "$reply", room_id: "!r:example.org" });
        vi.spyOn(reply, "threadRootId", "get").mockReturnValue("$post");
        const sending = new MatrixEvent({ type: "m.room.message", room_id: "!r:example.org" });
        sending.status = "sending" as MatrixEvent["status"];
        const room = {
            roomId: "!r:example.org",
            getLiveTimeline: () => ({ getEvents: () => [post, reply, sending] }),
            setUnreadNotificationCount: vi.fn(),
            setThreadUnreadNotificationCount: vi.fn(),
        } as unknown as Room;
        const client = {
            sendReadReceipt: vi.fn(async () => ({})),
            setRoomReadMarkers: vi.fn(async () => ({})),
        } as unknown as MatrixClient;

        await markPostsRead(room, client);

        expect(setMarkedUnreadState).toHaveBeenCalledWith(room, client, false);
        expect(client.sendReadReceipt).toHaveBeenCalledWith(post, ReceiptType.Read, false);
        expect(client.setRoomReadMarkers).toHaveBeenCalledWith("!r:example.org", "$post");
        expect(room.setUnreadNotificationCount).toHaveBeenCalledWith(NotificationCountType.Total, 0);
        expect(room.setThreadUnreadNotificationCount).not.toHaveBeenCalled();
    });
});
