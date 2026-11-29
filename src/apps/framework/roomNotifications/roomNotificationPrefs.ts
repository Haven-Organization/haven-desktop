/*
 * Haven - how a room's notifications reach the user, on top of the standard notification level.
 *
 * A room's notifications are On or Off, and when on, Default, All messages or Mentions and
 * keywords. Those stay exactly the push rules Element writes (RoomNotifs.ts), so every client
 * reads them the same way: Off is Element's Mute. What Haven adds, kept in room account data so it
 * follows the user across devices:
 *
 * - `popup`: whether a notification in this room shows a system notification.
 * - `sound`: whether Haven plays the notification sound for it.
 * - `levelWhenOn`: the level to go back to when notifications are turned on again, since the mute
 *   rule replaces the room's own rule and so doesn't keep it.
 *
 * Turning off the popup and the sound only changes how Haven alerts the user (Notifier.ts). The
 * notification still counts, badges the room and lists in the Notifications panel. Other clients
 * don't know these and keep alerting as usual.
 */

import { useEffect, useState } from "react";
import { type MatrixClient, type MatrixEvent, type Room, RoomEvent } from "matrix-js-sdk/src/matrix";

// Type-only: Notifier.ts imports this module, and RoomNotifs.ts's own imports lead back to it, so a
// runtime import here is a circular one that breaks startup. Its values are plain strings.
import type { RoomNotifState } from "../../../../element-web/apps/web/src/RoomNotifs";

const MUTE = "mute" as RoomNotifState.Mute;
const ALL_MESSAGES = "all_messages" as RoomNotifState.AllMessages;
const ALL_MESSAGES_LOUD = "all_messages_loud" as RoomNotifState.AllMessagesLoud;
const MENTIONS_ONLY = "mentions_only" as RoomNotifState.MentionsOnly;

export const ROOM_NOTIFICATION_PREFS_TYPE = "software.haven.room_notifications";

/** The levels notifications can be on at. */
export type RoomNotifLevel = Exclude<RoomNotifState, RoomNotifState.Mute>;

export interface RoomNotificationPrefs {
    /** Show a system notification. */
    popup: boolean;
    /** Play the notification sound. */
    sound: boolean;
    /** The level remembered while notifications are off. */
    levelWhenOn?: RoomNotifLevel;
}

const LEVELS: string[] = [ALL_MESSAGES, ALL_MESSAGES_LOUD, MENTIONS_ONLY];

function isLevel(value: unknown): value is RoomNotifLevel {
    return typeof value === "string" && LEVELS.includes(value);
}

// Haven's room account data type isn't part of the SDK's closed map of known types.
type UntypedRoomAccountData = {
    getAccountData(type: string): MatrixEvent | undefined;
};
type UntypedClient = {
    setRoomAccountData(roomId: string, type: string, content: Record<string, unknown>): Promise<unknown>;
};

function contentOf(room: Room | null | undefined): Record<string, unknown> {
    return (
        (room as unknown as UntypedRoomAccountData | undefined)
            ?.getAccountData(ROOM_NOTIFICATION_PREFS_TYPE)
            ?.getContent() ?? {}
    );
}

export function getRoomNotificationPrefs(room: Room | null | undefined): RoomNotificationPrefs {
    const content = contentOf(room);
    return {
        popup: content.popup !== false,
        sound: content.sound !== false,
        levelWhenOn: isLevel(content.level_when_on) ? content.level_when_on : undefined,
    };
}

/** Changes some of a room's preferences, keeping the rest (and fields a newer Haven added). */
export async function setRoomNotificationPrefs(
    client: MatrixClient,
    roomId: string,
    change: Partial<RoomNotificationPrefs>,
): Promise<void> {
    const content = { ...contentOf(client.getRoom(roomId)) };
    if (change.popup !== undefined) content.popup = change.popup;
    if (change.sound !== undefined) content.sound = change.sound;
    if ("levelWhenOn" in change) content.level_when_on = change.levelWhenOn;
    await (client as unknown as UntypedClient).setRoomAccountData(roomId, ROOM_NOTIFICATION_PREFS_TYPE, content);
}

/**
 * Turns a room's notifications on or off. `current` is its notification state now, and
 * `setState` sets it (through the room's echo chamber, so the change shows at once).
 */
export async function setRoomNotificationsOn(
    client: MatrixClient,
    roomId: string,
    on: boolean,
    current: RoomNotifState,
    setState: (state: RoomNotifState) => void,
): Promise<void> {
    if (on) {
        if (current !== MUTE) return;
        setState(getRoomNotificationPrefs(client.getRoom(roomId)).levelWhenOn ?? ALL_MESSAGES);
    } else {
        if (current === MUTE) return;
        setState(MUTE);
        await setRoomNotificationPrefs(client, roomId, { levelWhenOn: current });
    }
}

/** Live-updating {@link getRoomNotificationPrefs}. */
export function useRoomNotificationPrefs(room: Room | null | undefined): RoomNotificationPrefs {
    const [prefs, setPrefs] = useState(() => getRoomNotificationPrefs(room));
    useEffect(() => {
        setPrefs(getRoomNotificationPrefs(room));
        if (!room) return;
        const onAccountData = (ev: MatrixEvent): void => {
            if (ev.getType() === ROOM_NOTIFICATION_PREFS_TYPE) setPrefs(getRoomNotificationPrefs(room));
        };
        room.on(RoomEvent.AccountData, onAccountData);
        return () => {
            room.off(RoomEvent.AccountData, onAccountData);
        };
    }, [room]);
    return prefs;
}
