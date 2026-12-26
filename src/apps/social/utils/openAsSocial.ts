/*
 * Social Overlay - openAsSocial
 *
 * Whether a room opened in the regular room view shows as its Social page (SocialRoomPage.tsx):
 * with the "Social.openRoomsAsSocial" setting on, for a profile or group the user has joined.
 * Invites and previews keep the regular view, which has the buttons for them.
 */

import { KnownMembership, type Room } from "matrix-js-sdk/src/matrix";

import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { isSocialRoom } from "./room-classifier";

export const OPEN_AS_SOCIAL_SETTING = "Social.openRoomsAsSocial";

export function opensAsSocial(room: Room | undefined): boolean {
    if (!room || !SettingsStore.getValue(OPEN_AS_SOCIAL_SETTING)) return false;
    return room.getMyMembership() === KnownMembership.Join && isSocialRoom(room);
}
