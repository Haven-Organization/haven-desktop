/*
 * Social Overlay - openAsSocial tests
 *
 * A profile or group known only by its room summary shows Social's follow page in the room view
 * (SocialRoomPreviewPage) rather than the knock screen - see socialPreviewFromSummary.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { type RoomSummary } from "matrix-js-sdk/src/matrix";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { socialPreviewFromSummary } from "./openAsSocial";
import { MSC4501_ROOM_TYPE_GROUP, MSC4501_ROOM_TYPE_PROFILE } from "./room-classifier";

function summary(fields: Record<string, unknown>): RoomSummary {
    return {
        room_id: "!room:example.org",
        name: "Name",
        topic: "Bio",
        avatar_url: "mxc://example.org/avatar",
        world_readable: true,
        guest_can_join: false,
        num_joined_members: 1,
        ...fields,
    } as unknown as RoomSummary;
}

describe("socialPreviewFromSummary", () => {
    afterEach(() => vi.restoreAllMocks());

    const settingOn = (on: boolean): void => {
        vi.spyOn(SettingsStore, "getValue").mockImplementation(
            ((name: string) => name === "Social.openRoomsAsSocial" && on) as typeof SettingsStore.getValue,
        );
    };

    it("shows a profile you can ask to follow", () => {
        settingOn(true);
        expect(
            socialPreviewFromSummary(summary({ room_type: MSC4501_ROOM_TYPE_PROFILE, join_rule: "knock_restricted" })),
        ).toEqual({
            joinRule: "knock",
            name: "Name",
            avatarUrl: "mxc://example.org/avatar",
            topic: "Bio",
            roomType: MSC4501_ROOM_TYPE_PROFILE,
        });
    });

    it("shows a public group", () => {
        settingOn(true);
        expect(
            socialPreviewFromSummary(summary({ room_type: MSC4501_ROOM_TYPE_GROUP, join_rule: "public" }))?.joinRule,
        ).toBe("public");
    });

    it("keeps the stock view for an ordinary room", () => {
        settingOn(true);
        expect(socialPreviewFromSummary(summary({ join_rule: "knock" }))).toBeNull();
    });

    it("keeps the stock view for an invite-only profile", () => {
        settingOn(true);
        expect(
            socialPreviewFromSummary(summary({ room_type: MSC4501_ROOM_TYPE_PROFILE, join_rule: "invite" })),
        ).toBeNull();
    });

    it("keeps the stock view with the setting off", () => {
        settingOn(false);
        expect(
            socialPreviewFromSummary(summary({ room_type: MSC4501_ROOM_TYPE_PROFILE, join_rule: "knock" })),
        ).toBeNull();
    });

    it("keeps the stock view without a summary", () => {
        settingOn(true);
        expect(socialPreviewFromSummary(undefined)).toBeNull();
    });
});
