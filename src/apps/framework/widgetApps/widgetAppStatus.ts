/*
 * Haven apps framework - whether a widget app can be shown, and why not when it can't. See
 * WidgetAppView.tsx, which shows it, and popOutWidgetApp.ts.
 */

import { KnownMembership, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import { findWidgetInRoom, getWidgetStateEvent, widgetAppRoomId, type WidgetAppEntry } from "./widgetApps";
import { needsRoom } from "./widgetTemplate";

export type WidgetAppStatus =
    /** It runs in this room, or (null) without one. */
    | { kind: "available"; room: Room | null }
    /** It's of a kind that only works in a room, and none is chosen. */
    | { kind: "needsRoom" }
    /** Its room doesn't have it any more: removedBy is whoever removed it, when the room says. */
    | { kind: "removed"; room: Room; removedBy: string | null }
    | { kind: "upgraded"; room: Room; newRoomId: string }
    | { kind: "left"; room: Room | null };

/** Where the widget stands now, for the page to show. */
export function getWidgetAppStatus(client: MatrixClient, entry: WidgetAppEntry): WidgetAppStatus {
    const roomId = widgetAppRoomId(client, entry);
    if (!roomId) return needsRoom(entry.content) ? { kind: "needsRoom" } : { kind: "available", room: null };

    const room = client.getRoom(roomId);
    if (!room || room.getMyMembership() !== KnownMembership.Join) return { kind: "left", room };
    if (findWidgetInRoom(room, entry)) return { kind: "available", room };

    const newRoomId = room.currentState.getStateEvents("m.room.tombstone", "")?.getContent()?.replacement_room;
    if (typeof newRoomId === "string" && newRoomId) return { kind: "upgraded", room, newRoomId };

    const removal = entry.linked?.roomId === roomId ? getWidgetStateEvent(room, entry.linked.widgetId) : null;
    return { kind: "removed", room, removedBy: removal?.getSender() ?? null };
}
