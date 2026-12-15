/*
 * Haven apps framework - multiple accounts: the rooms an account other than the primary is in,
 * for choosing which of them Secondary Sync shows (Settings > Account > Manage Accounts).
 *
 * One /sync with a filter that leaves out everything but the few state events naming a room: no
 * timeline, no members, no account data. It works the same whatever the sync method.
 */

import { EventType, Method, createClient } from "matrix-js-sdk/src/matrix";

import { loadAccountCredentials, type StoredAccount } from "./accounts";

export interface OtherRoom {
    roomId: string;
    name: string;
    avatarUrl?: string;
    /** No name of its own: named after its members (most likely a DM). */
    unnamed: boolean;
}

const FILTER = {
    room: {
        timeline: { limit: 0 },
        state: {
            types: [EventType.RoomName, EventType.RoomAvatar, EventType.RoomCanonicalAlias, EventType.RoomCreate],
            lazy_load_members: true,
        },
        ephemeral: { not_types: ["*"] },
        account_data: { not_types: ["*"] },
        include_leave: false,
    },
    presence: { not_types: ["*"] },
    account_data: { not_types: ["*"] },
};

interface StateEvent {
    type: string;
    state_key?: string;
    content?: Record<string, unknown>;
}

interface JoinedRoom {
    state?: { events?: StateEvent[] };
    summary?: { "m.heroes"?: string[] };
}

/** The rooms `account` is in (spaces left out), sorted by name. */
export async function fetchOtherRooms(account: StoredAccount): Promise<OtherRoom[]> {
    if (!account.hsUrl) return [];
    const credentials = await loadAccountCredentials(account);
    if (!credentials) throw new Error(`No stored session for ${account.userId}`);
    const client = createClient({ baseUrl: account.hsUrl, accessToken: credentials.accessToken });

    const response = await client.http.authedRequest<{ rooms?: { join?: Record<string, JoinedRoom> } }>(
        Method.Get,
        "/sync",
        { filter: JSON.stringify(FILTER), timeout: "0", set_presence: "offline" },
    );

    const rooms: OtherRoom[] = [];
    for (const [roomId, joined] of Object.entries(response.rooms?.join ?? {})) {
        const state = (type: string): Record<string, unknown> | undefined =>
            joined.state?.events?.find((e) => e.type === type && !e.state_key)?.content;
        if (state(EventType.RoomCreate)?.type === "m.space") continue;

        const roomName = state(EventType.RoomName)?.name;
        const alias = state(EventType.RoomCanonicalAlias)?.alias;
        const heroes = (joined.summary?.["m.heroes"] ?? []).filter((h) => h !== account.userId);
        const avatarUrl = state(EventType.RoomAvatar)?.url;
        const named = typeof roomName === "string" && roomName.trim() !== "";
        rooms.push({
            roomId,
            name: named
                ? (roomName as string)
                : typeof alias === "string"
                  ? alias
                  : heroes.length
                    ? heroes.join(", ")
                    : roomId,
            avatarUrl: typeof avatarUrl === "string" ? avatarUrl : undefined,
            unnamed: !named && typeof alias !== "string",
        });
    }
    return rooms.sort((a, b) => a.name.localeCompare(b.name));
}
