// @vitest-environment happy-dom
// Who a new post goes out as, and where: the account is chosen first, then one of its rooms.
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

const PRIMARY = "@primary:example.org";
const OTHER = "@other:example.org";

const state = vi.hoisted(() => ({
    profiles: {} as Record<string, string | null>,
    otherRooms: [] as unknown[],
    /** What waiting for the room gives, or undefined if it can't be synced. */
    synced: undefined as unknown,
    requested: [] as string[],
}));
vi.mock("../../../../element-web/apps/web/src/settings/SettingsStore", () => ({
    default: { getValue: () => true, watchSetting: () => "", unwatchSetting: () => {} },
}));
vi.mock("../../framework/multiAccount/otherRooms", () => ({
    cachedAccountRooms: () => undefined,
    loadAccountRooms: async () => state.otherRooms,
}));
vi.mock("../../framework/multiAccount/secondarySync", async (original) => ({
    ...(await original<object>()),
    getSecondaryClient: () => state.synced,
    requestRoom: (userId: string, roomId: string) => state.requested.push(`${userId} ${roomId}`),
    waitForSecondaryRoom: async () => state.synced,
}));
vi.mock("./useProfileRoomLink", () => ({
    useProfileRoomLink: (_c: unknown, userId: string) => state.profiles[userId],
}));
vi.mock("./social-actions", () => ({
    canPostIn: (room: { postable: string[] }, userId: string) => room.postable.includes(userId),
}));

import { getPostSender } from "../../framework/multiAccount/sendAs";
import { usePostTarget } from "./postTarget";

const room = (roomId: string, postable: string[]): Room =>
    ({ roomId, postable, isSpaceRoom: () => false, getMyMembership: () => "join" }) as unknown as Room;

const clientWith = (userId: string, rooms: Room[]): MatrixClient => {
    const getRoom = (id: string): Room | null => rooms.find((r) => r.roomId === id) ?? null;
    return {
        getUserId: () => userId,
        getSafeUserId: () => userId,
        getVisibleRooms: () => rooms,
        getAccountData: () => undefined,
        getRoom,
        store: { getRoom },
    } as unknown as MatrixClient;
};

describe("usePostTarget", () => {
    const primary = clientWith(PRIMARY, [room("!mine:x", [PRIMARY]), room("!group:x", [PRIMARY]), room("!no:x", [])]);

    beforeEach(() => {
        // Secondary Sync needn't be on for it.
        localStorage.setItem("haven_accounts", JSON.stringify([{ userId: OTHER, dbPrefix: "haven-2" }]));
        state.profiles = { [PRIMARY]: "!mine:x", [OTHER]: "!theirs:x" };
        state.otherRooms = [room("!theirs:x", [OTHER]), room("!group:x", [OTHER])];
        state.synced = clientWith(OTHER, state.otherRooms as Room[]);
        state.requested = [];
    });

    it("starts with the primary's profile", () => {
        const { result } = renderHook(() => usePostTarget(primary));
        expect(result.current).toMatchObject({ account: PRIMARY, roomId: "!mine:x", isProfile: true, client: primary });
    });

    it("moves to the profile of the account chosen, synced for it and sent by it", async () => {
        const { result, unmount } = renderHook(() => usePostTarget(primary));
        act(() => result.current.setRoomId("!group:x"));
        act(() => result.current.setAccount(OTHER));
        await waitFor(() => expect(result.current.client).toBe(state.synced));
        expect(result.current).toMatchObject({ account: OTHER, roomId: "!theirs:x", isProfile: true, blocked: false });
        expect(state.requested).toEqual([`${OTHER} !theirs:x`]);
        expect(getPostSender(primary, "!theirs:x")).toBe(OTHER);
        unmount();
        expect(getPostSender(primary, "!theirs:x")).toBe(PRIMARY);
    });

    it("has no room selected when the account has no profile", async () => {
        state.profiles[OTHER] = null;
        const { result } = renderHook(() => usePostTarget(primary));
        await act(async () => result.current.setAccount(OTHER));
        expect(result.current).toMatchObject({ account: OTHER, roomId: "", room: null });
        expect(state.requested).toEqual([]);
    });

    it("says when the room can't be synced, and tries again when it's picked again", async () => {
        const synced = state.synced;
        state.synced = undefined;
        const { result } = renderHook(() => usePostTarget(primary, { account: OTHER, roomId: "!group:x" }));
        await waitFor(() => expect(result.current.failed).toBe(true));
        expect(result.current.client).toBeUndefined();
        state.synced = synced;
        act(() => result.current.setRoomId("!group:x"));
        await waitFor(() => expect(result.current.client).toBe(synced));
        expect(result.current.failed).toBe(false);
    });
});
