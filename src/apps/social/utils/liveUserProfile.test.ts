import { afterEach, describe, it, expect, vi } from "vitest";
import { type MatrixClient, User } from "matrix-js-sdk/src/matrix";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import {
    EXTERNAL_HANDLE_UNSTABLE_KEY,
    extractProfileRoom,
    fetchUserProfile,
    fillUserFromProfile,
} from "./liveUserProfile";
import { MSC4501_PROFILE_ROOM_ID_KEY_LEGACY, MSC4501_PROFILE_ROOM_KEY } from "./room-classifier";

describe("fillUserFromProfile", () => {
    const userId = "@someone:example.com";

    it("fills a bare user's name and avatar from the profile without touching the original", () => {
        const user = new User(userId);
        user.presence = "online";

        const filled = fillUserFromProfile(user, { displayName: "Someone", avatarUrl: "mxc://example.com/a" });

        expect(filled).not.toBe(user);
        expect(filled.userId).toBe(userId);
        expect(filled.rawDisplayName).toBe("Someone");
        expect(filled.displayName).toBe("Someone");
        expect(filled.avatarUrl).toBe("mxc://example.com/a");
        expect(filled.presence).toBe("online");
        expect(user.rawDisplayName).toBe(userId);
        expect(user.avatarUrl).toBeUndefined();
    });

    it("keeps a name and avatar the user already has", () => {
        const user = new User(userId);
        user.setRawDisplayName("Known Name");
        user.setDisplayName("Known Name");
        user.setAvatarUrl("mxc://example.com/known");

        expect(fillUserFromProfile(user, { displayName: "Other", avatarUrl: "mxc://example.com/other" })).toBe(user);
    });

    it("fills only the avatar when the user already has a name", () => {
        const user = new User(userId);
        user.setRawDisplayName("Known Name");
        user.setDisplayName("Known Name");

        const filled = fillUserFromProfile(user, { displayName: "Other", avatarUrl: "mxc://example.com/a" });

        expect(filled.rawDisplayName).toBe("Known Name");
        expect(filled.avatarUrl).toBe("mxc://example.com/a");
    });

    it("returns the user unchanged when there is no profile or it has nothing to add", () => {
        const user = new User(userId);
        expect(fillUserFromProfile(user, null)).toBe(user);
        expect(fillUserFromProfile(user, {})).toBe(user);
    });
});

describe("extractProfileRoom", () => {
    it("reads the current block shape with its via servers", () => {
        expect(extractProfileRoom({ [MSC4501_PROFILE_ROOM_KEY]: { room_id: "!r:example.com", via: ["a.example"] } })).toEqual({
            roomId: "!r:example.com",
            via: ["a.example"],
        });
    });

    it("falls back to the legacy room ID field", () => {
        expect(extractProfileRoom({ [MSC4501_PROFILE_ROOM_ID_KEY_LEGACY]: "!old:example.com" })).toEqual({
            roomId: "!old:example.com",
            via: [],
        });
    });

    it("is undefined when nothing, or an empty link, is set", () => {
        expect(extractProfileRoom({})).toBeUndefined();
        expect(extractProfileRoom({ [MSC4501_PROFILE_ROOM_KEY]: { room_id: "" } })).toBeUndefined();
    });
});

describe("fetchUserProfile's MSC4503 external handle", () => {
    const handle = { handle: "@someone@example.social", protocol: { id: "activitypub" } };
    const client = {
        getProfileInfo: async () => ({ displayname: "Someone", [EXTERNAL_HANDLE_UNSTABLE_KEY]: handle }),
    } as unknown as MatrixClient;

    afterEach(() => vi.restoreAllMocks());

    function labOn(on: boolean): void {
        const getValue = SettingsStore.getValue;
        vi.spyOn(SettingsStore, "getValue").mockImplementation(((name: string, ...rest: unknown[]) =>
            name === "feature_msc4503_external_handles"
                ? on
                : (getValue as (...args: unknown[]) => unknown)(name, ...rest)) as typeof SettingsStore.getValue);
    }

    it("leaves the handle out while the lab is off", async () => {
        labOn(false);
        const profile = await fetchUserProfile(client, "@lab-off:example.com");
        expect(profile.displayName).toBe("Someone");
        expect(profile.externalHandle).toBeUndefined();
    });

    it("reads the handle with the lab on", async () => {
        labOn(true);
        const profile = await fetchUserProfile(client, "@lab-on:example.com");
        expect(profile.externalHandle?.handle).toBe("@someone@example.social");
        expect(profile.externalHandle?.protocol.id).toBe("activitypub");
    });
});
