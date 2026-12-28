/*
 * Social Overlay - markPostsRead
 *
 * Marks a profile or group's top-level posts as read, leaving its replies unread: what its page's
 * Posts and Media tabs show (SocialRoomPage.tsx). Posts & Replies marks the whole room read instead,
 * with clearRoomNotification. The receipt goes on the room's latest top-level post as a threaded
 * one, which leaves each thread's own receipt where it was, and any newer cross-posted reply unread.
 */

import {
    NotificationCountType,
    type MatrixClient,
    type MatrixEvent,
    ReceiptType,
    type Room,
} from "matrix-js-sdk/src/matrix";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { isReplyCrossPost } from "./roomTabs";
import { setMarkedUnreadState } from "../../../../element-web/apps/web/src/utils/notifications";

/** The latest event of the room's main timeline the server has, other than a cross-posted reply. */
function lastMainEvent(room: Room): MatrixEvent | undefined {
    const events = room.getLiveTimeline().getEvents();
    for (let i = events.length - 1; i >= 0; i--) {
        const event = events[i];
        if (!event.status && event.getId() && !event.threadRootId && !isReplyCrossPost(event)) return event;
    }
    return undefined;
}

export async function markPostsRead(room: Room, client: MatrixClient): Promise<void> {
    await setMarkedUnreadState(room, client, false);
    const event = lastMainEvent(room);
    if (!event) return;
    const receiptType = SettingsStore.getValue("sendReadReceipts", room.roomId)
        ? ReceiptType.Read
        : ReceiptType.ReadPrivate;
    try {
        await Promise.all([
            client.sendReadReceipt(event, receiptType, false),
            client.setRoomReadMarkers(room.roomId, event.getId()!),
        ]);
    } finally {
        // As clearRoomNotification does, in case the server's counts are stuck; only the room's
        // own, not its threads'.
        room.setUnreadNotificationCount(NotificationCountType.Highlight, 0);
        room.setUnreadNotificationCount(NotificationCountType.Total, 0);
    }
}
