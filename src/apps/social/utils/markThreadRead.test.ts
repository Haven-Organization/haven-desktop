// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
    type MatrixClient,
    MatrixEvent,
    NotificationCountType,
    ReceiptType,
    type Room,
} from "matrix-js-sdk/src/matrix";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { markThreadRead } from "./markThreadRead";

function setup(readIds: string[] = []): { room: Room; client: MatrixClient; reply: MatrixEvent } {
    const root = new MatrixEvent({ type: "m.room.message", event_id: "$root", room_id: "!r:example.org" });
    const reply = new MatrixEvent({ type: "m.room.message", event_id: "$reply", room_id: "!r:example.org" });
    const sending = new MatrixEvent({ type: "m.room.message", room_id: "!r:example.org" });
    sending.status = "sending" as MatrixEvent["status"];
    const room = {
        roomId: "!r:example.org",
        getThread: (id: string) => (id === "$root" ? { events: [root, reply, sending] } : null),
        hasUserReadEvent: (_userId: string, eventId: string) => readIds.includes(eventId),
        setThreadUnreadNotificationCount: vi.fn(),
    } as unknown as Room;
    const client = {
        getSafeUserId: () => "@me:example.org",
        sendReadReceipt: vi.fn(async () => ({})),
    } as unknown as MatrixClient;
    return { room, client, reply };
}

describe("markThreadRead", () => {
    it("sends a receipt on the thread's latest reply and clears its counts", async () => {
        vi.spyOn(SettingsStore, "getValue").mockReturnValue(true);
        const { room, client, reply } = setup(["$root"]);

        await markThreadRead(room, client, "$root");

        expect(client.sendReadReceipt).toHaveBeenCalledWith(reply, ReceiptType.Read);
        expect(room.setThreadUnreadNotificationCount).toHaveBeenCalledWith("$root", NotificationCountType.Highlight, 0);
        expect(room.setThreadUnreadNotificationCount).toHaveBeenCalledWith("$root", NotificationCountType.Total, 0);
    });

    it("sends a private receipt when read receipts are off", async () => {
        vi.spyOn(SettingsStore, "getValue").mockReturnValue(false);
        const { room, client, reply } = setup();

        await markThreadRead(room, client, "$root");

        expect(client.sendReadReceipt).toHaveBeenCalledWith(reply, ReceiptType.ReadPrivate);
    });

    it("does nothing when the latest reply is already read, or there is no thread", async () => {
        const { room, client } = setup(["$reply"]);

        await markThreadRead(room, client, "$root");
        await markThreadRead(room, client, "$other");

        expect(client.sendReadReceipt).not.toHaveBeenCalled();
    });
});
