/*
 * Social Overlay - markThreadRead
 *
 * Marks a post's replies read while the post is open (SocialPostView.tsx). The receipt on the
 * post itself is a main timeline one, so the thread under it needs its own, on its latest reply,
 * as stock ThreadView sends. Without it the thread stays unread in the Threads Activity Centre,
 * which only drops a thread once its latest event is read.
 */

import {
    NotificationCountType,
    type MatrixClient,
    type MatrixEvent,
    ReceiptType,
    type Room,
} from "matrix-js-sdk/src/matrix";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { ownUserIdIn } from "../../framework/multiAccount/borrowedRooms";

/** The latest event of the thread the server has, or undefined when it has no replies yet. */
function lastThreadEvent(room: Room, rootId: string): MatrixEvent | undefined {
    const events = room.getThread(rootId)?.events ?? [];
    for (let i = events.length - 1; i >= 0; i--) {
        const event = events[i];
        if (!event.status && event.getId() && event.getId() !== rootId) return event;
    }
    return undefined;
}

/** Sends a receipt on the latest reply of the thread under `rootId`, unless it's already read. */
export async function markThreadRead(room: Room, client: MatrixClient, rootId: string): Promise<void> {
    const event = lastThreadEvent(room, rootId);
    if (!event) return;
    if (room.hasUserReadEvent(ownUserIdIn(room.roomId, client.getSafeUserId()), event.getId()!)) return;
    const receiptType = SettingsStore.getValue("sendReadReceipts", room.roomId)
        ? ReceiptType.Read
        : ReceiptType.ReadPrivate;
    try {
        await client.sendReadReceipt(event, receiptType);
    } finally {
        // The server's counts only clear at its next sync; clear the thread's own now, as
        // markPostsRead does for the room's.
        room.setThreadUnreadNotificationCount(rootId, NotificationCountType.Highlight, 0);
        room.setThreadUnreadNotificationCount(rootId, NotificationCountType.Total, 0);
    }
}
