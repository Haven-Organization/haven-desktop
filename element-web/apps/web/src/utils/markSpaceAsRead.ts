/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";

import type SpaceStore from "../stores/spaces/SpaceStore";
import { clearRoomNotification, getMarkedUnreadState } from "./notifications";

/** How many rooms to mark at a time, so a big space doesn't send hundreds of requests at once. */
const BATCH_SIZE = 10;

/** Marks a space, the spaces inside it at every level, and all their unread rooms as read. */
export async function markSpaceAsRead(space: Room, client: MatrixClient, spaceStore: SpaceStore): Promise<void> {
    const rooms = new Set<Room>(spaceStore.getNotificationState(space.roomId).getUnreadRooms());

    spaceStore.traverseSpace(space.roomId, (spaceId) => {
        const room = client.getRoom(spaceId);
        if (room?.getMyMembership() !== KnownMembership.Join) return;
        // A space's own events never show as unread, so check its receipt directly.
        const lastEventId = room.getLastLiveEvent()?.getId();
        const isRead = !lastEventId || room.hasUserReadEvent(room.myUserId, lastEventId);
        if (!isRead || getMarkedUnreadState(room)) rooms.add(room);
    });

    const queue = [...rooms];
    while (queue.length) {
        const batch = queue.splice(0, BATCH_SIZE);
        const results = await Promise.allSettled(batch.map((room) => clearRoomNotification(room, client)));
        results.forEach((result, i) => {
            if (result.status === "rejected") {
                logger.warn(`Failed to mark ${batch[i].roomId} as read`, result.reason);
            }
        });
    }
}
