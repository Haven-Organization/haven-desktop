/*
 * Social Overlay - openAsSocial
 *
 * Whether a room opened in the regular room view shows as its Social page (SocialRoomPage.tsx):
 * with the "Social.openRoomsAsSocial" setting on, for a profile or group the user has joined.
 * Invites and peeked rooms keep the regular view, which has the buttons for them.
 *
 * A profile or group the user's server can't read at all (not in it, not peekable) shows Social's
 * follow page instead of the stock knock screen: see socialPreviewFromSummary.
 */

import { JoinRule, KnownMembership, type Room, type RoomSummary } from "matrix-js-sdk/src/matrix";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { isGroupRoomType, isProfileRoomType, isSocialRoom } from "./room-classifier";

export const OPEN_AS_SOCIAL_SETTING = "Social.openRoomsAsSocial";

export function opensAsSocial(room: Room | undefined): boolean {
    if (!room || !SettingsStore.getValue(OPEN_AS_SOCIAL_SETTING)) return false;
    return room.getMyMembership() === KnownMembership.Join && isSocialRoom(room);
}

/** What SocialProfilePreview shows for a profile or group, from its public room summary. */
export interface SocialSummaryPreview {
    joinRule: "public" | "knock";
    name?: string;
    avatarUrl?: string;
    topic?: string;
    roomType?: string;
}

/**
 * The follow page to show in the room view for a room known only by its summary (MSC3266), with the
 * setting on: for a profile or group anyone can follow or ask to follow. Null for anything else,
 * which keeps the stock view.
 */
export function socialPreviewFromSummary(summary: RoomSummary | undefined): SocialSummaryPreview | null {
    if (!summary || !SettingsStore.getValue(OPEN_AS_SOCIAL_SETTING)) return null;
    if (!isProfileRoomType(summary.room_type) && !isGroupRoomType(summary.room_type)) return null;
    // Typed narrowly as Knock | Public; servers also send knock_restricted.
    const joinRule = summary.join_rule as unknown as string | undefined;
    const kind =
        joinRule === JoinRule.Public
            ? "public"
            : joinRule === JoinRule.Knock || joinRule === JoinRule.KnockRestricted
              ? "knock"
              : null;
    if (!kind) return null;
    return {
        joinRule: kind,
        name: summary.name,
        avatarUrl: summary.avatar_url,
        topic: summary.topic,
        roomType: summary.room_type,
    };
}
