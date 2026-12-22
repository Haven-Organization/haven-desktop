/*
 * Haven apps framework - multiple accounts: the rooms an account other than the primary is in,
 * for choosing which of them Secondary Sync shows (Settings > Account > Manage Accounts), and which
 * to post to as it (Social's "Post to" picker).
 *
 * One /sync with a filter that leaves out everything but the few state events naming a room: no
 * timeline, no members, no account data. It works the same whatever the sync method.
 */

import {
    EventType,
    MatrixEvent,
    Method,
    Room,
    createClient,
    type IStateEvent,
    type MatrixClient,
} from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";

import { MSC4501_PROFILE_USER_ID_KEY } from "../../social/utils/room-classifier";
import { loadAccountCredentials, type StoredAccount } from "./accounts";

export interface OtherRoom {
    roomId: string;
    name: string;
    avatarUrl?: string;
    /** No name of its own: named after its members (most likely a DM). */
    unnamed: boolean;
}

/** The state that says what a room is called. */
const NAMING = [EventType.RoomName, EventType.RoomAvatar, EventType.RoomCanonicalAlias, EventType.RoomCreate];
/** And who may post there. */
const POSTING = [
    EventType.RoomPowerLevels,
    EventType.RoomEncryption,
    EventType.RoomTombstone,
    MSC4501_PROFILE_USER_ID_KEY,
];

const filterFor = (types: string[]): object => ({
    room: {
        timeline: { limit: 0 },
        state: { types, lazy_load_members: true },
        ephemeral: { not_types: ["*"] },
        account_data: { not_types: ["*"] },
        include_leave: false,
    },
    presence: { not_types: ["*"] },
    account_data: { not_types: ["*"] },
});

interface JoinedRoom {
    state?: { events?: IStateEvent[] };
    summary?: { "m.heroes"?: string[] };
}

/** The rooms `account` is in, with their state of the given types, and a client for it. */
async function fetchJoined(
    account: StoredAccount,
    types: string[],
): Promise<{ client: MatrixClient; joined: Record<string, JoinedRoom> }> {
    const credentials = await loadAccountCredentials(account);
    if (!credentials) throw new Error(`No stored session for ${account.userId}`);
    const client = createClient({
        baseUrl: account.hsUrl!,
        accessToken: credentials.accessToken,
        userId: account.userId,
    });
    const response = await client.http.authedRequest<{ rooms?: { join?: Record<string, JoinedRoom> } }>(
        Method.Get,
        "/sync",
        { filter: JSON.stringify(filterFor(types)), timeout: "0", set_presence: "offline" },
    );
    return { client, joined: response.rooms?.join ?? {} };
}

const ROOMS_MAX_AGE_MS = 5 * 60 * 1000;
const accountRooms = new Map<string, { rooms: Room[]; fetchedAt: number }>();
const loadingRooms = new Map<string, Promise<Room[]>>();

/** What loadAccountRooms last gave for an account, however old. */
export function cachedAccountRooms(userId: string): Room[] | undefined {
    return accountRooms.get(userId)?.rooms;
}

/**
 * The rooms `account` is in, as Room objects holding only what names them and says who may post.
 * They don't update and have no messages: they're for listing, until one is synced (requestRoom).
 */
export function loadAccountRooms(account: StoredAccount): Promise<Room[]> {
    const { userId } = account;
    const known = accountRooms.get(userId);
    if (known && Date.now() - known.fetchedAt < ROOMS_MAX_AGE_MS) return Promise.resolve(known.rooms);
    const inFlight = loadingRooms.get(userId);
    if (inFlight) return inFlight;
    const load = (async (): Promise<Room[]> => {
        if (!account.hsUrl) return [];
        const { client, joined } = await fetchJoined(account, [...NAMING, ...POSTING]);
        const rooms: Room[] = [];
        for (const [roomId, { state, summary }] of Object.entries(joined)) {
            const events = state?.events ?? [];
            if (events.some((e) => e.type === EventType.RoomTombstone)) continue;
            const room = new Room(roomId, client, userId);
            room.currentState.setStateEvents(events.map((e) => new MatrixEvent({ ...e, room_id: roomId })));
            room.updateMyMembership(KnownMembership.Join);
            if (summary?.["m.heroes"]) room.setSummary({ "m.heroes": summary["m.heroes"] });
            room.recalculate();
            rooms.push(room);
        }
        rooms.sort((a, b) => a.name.localeCompare(b.name));
        accountRooms.set(userId, { rooms, fetchedAt: Date.now() });
        return rooms;
    })().finally(() => loadingRooms.delete(userId));
    loadingRooms.set(userId, load);
    return load;
}

/** The rooms `account` is in (spaces left out), sorted by name. */
export async function fetchOtherRooms(account: StoredAccount): Promise<OtherRoom[]> {
    if (!account.hsUrl) return [];
    const { joined: joinedRooms } = await fetchJoined(account, NAMING);

    const rooms: OtherRoom[] = [];
    for (const [roomId, joined] of Object.entries(joinedRooms)) {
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
