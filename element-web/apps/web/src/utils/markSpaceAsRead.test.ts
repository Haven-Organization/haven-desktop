/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type MatrixClient, NotificationCountType, PendingEventOrdering, Room } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { stubClient } from "test-utils";

import { markSpaceAsRead } from "./markSpaceAsRead";
import * as notifications from "./notifications";
import type SpaceStore from "../stores/spaces/SpaceStore";
import { SpaceNotificationState } from "../stores/notifications/SpaceNotificationState";
import { RoomNotificationState } from "../stores/notifications/RoomNotificationState";
import { RoomNotificationStateStore } from "../stores/notifications/RoomNotificationStateStore";

describe("markSpaceAsRead", () => {
    // Nostr > (PosterChan > Git, Wrongthink), with a room in each
    const TREE: Record<string, string[]> = {
        "!nostr": ["!posterchan", "!wrongthink"],
        "!posterchan": ["!git"],
        "!git": [],
        "!wrongthink": [],
    };
    let client: MatrixClient;
    let rooms: Map<string, Room>;
    let cleared: string[];
    let spaceStore: SpaceStore;
    let states: Map<string, SpaceNotificationState>;
    let roomStates: Map<Room, RoomNotificationState>;

    const mkRoom = (roomId: string, membership = KnownMembership.Join): Room => {
        const room = new Room(roomId, client, client.getSafeUserId(), {
            pendingEventOrdering: PendingEventOrdering.Detached,
        });
        room.updateMyMembership(membership);
        rooms.set(roomId, room);
        return room;
    };
    const below = (spaceId: string): string[] => [spaceId, ...TREE[spaceId].flatMap(below)];

    beforeEach(() => {
        client = stubClient();
        rooms = new Map();
        cleared = [];
        vi.mocked(client.getRoom).mockImplementation((id) => rooms.get(id!) ?? null);
        states = new Map();
        roomStates = new Map();
        vi.spyOn(RoomNotificationStateStore.instance, "getRoomState").mockImplementation((room) => {
            if (!roomStates.has(room)) roomStates.set(room, new RoomNotificationState(room, true));
            return roomStates.get(room)!;
        });
        for (const id of Object.keys(TREE)) {
            mkRoom(id);
            mkRoom(`${id}-room`).setUnreadNotificationCount(NotificationCountType.Total, 2);
        }
        for (const id of Object.keys(TREE)) {
            const state = new SpaceNotificationState();
            state.setRooms(below(id).map((s) => rooms.get(`${s}-room`)!));
            states.set(id, state);
        }
        spaceStore = {
            getNotificationState: (id: string) => states.get(id)!,
            traverseSpace: (id: string, fn: (id: string) => void) => below(id).forEach(fn),
        } as unknown as SpaceStore;
        vi.spyOn(notifications, "clearRoomNotification").mockImplementation(async (room) => {
            cleared.push(room.roomId);
            return {};
        });
    });

    afterEach(() => {
        states.forEach((state) => state.destroy());
        roomStates.forEach((state) => state.destroy());
        vi.restoreAllMocks();
    });

    it("marks every level inside a top-level space", async () => {
        await markSpaceAsRead(rooms.get("!nostr")!, client, spaceStore);
        expect(cleared.sort()).toEqual(["!git-room", "!nostr-room", "!posterchan-room", "!wrongthink-room"]);
    });

    it("marks only what's inside a subspace", async () => {
        await markSpaceAsRead(rooms.get("!posterchan")!, client, spaceStore);
        expect(cleared.sort()).toEqual(["!git-room", "!posterchan-room"]);
    });

    it("also marks spaces that were marked as unread themselves", async () => {
        vi.spyOn(notifications, "getMarkedUnreadState").mockImplementation((room) => room.roomId === "!git");
        await markSpaceAsRead(rooms.get("!posterchan")!, client, spaceStore);
        expect(cleared).toContain("!git");
        expect(cleared).not.toContain("!posterchan");
    });

    it("carries on past a room that fails", async () => {
        vi.mocked(notifications.clearRoomNotification).mockImplementation(async (room) => {
            if (room.roomId === "!nostr-room") throw new Error("no");
            cleared.push(room.roomId);
            return {};
        });
        await markSpaceAsRead(rooms.get("!nostr")!, client, spaceStore);
        expect(cleared).toHaveLength(3);
    });

    it("leaves out invites, read rooms and what they'd show a badge for", () => {
        const state = new SpaceNotificationState();
        states.set("!other", state);
        const invite = mkRoom("!invite", KnownMembership.Invite);
        state.setRooms([invite, mkRoom("!read")]);
        expect(state.hasUnreadRooms).toBe(false);
        expect(state.getUnreadRooms()).toEqual([]);

        const unread = rooms.get("!git-room")!;
        state.setRooms([invite, unread]);
        expect(state.hasUnreadRooms).toBe(true);
        expect(state.getUnreadRooms()).toEqual([unread]);
    });
});
