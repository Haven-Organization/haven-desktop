/*
 * Social Overlay - member info's "Block from posting" / "Allow posting" (UserInfoAdminToolsContainer),
 * in a profile or group room: moves the member's power level across the one posting takes, so
 * their top-level messages go to the room's chat or its timeline (socialChat.ts).
 */

import React, { type JSX } from "react";
import { EventType, type Room, type RoomMember } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";
import { MenuItem } from "@vector-im/compound-web";
import { BlockIcon, CheckIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import Modal from "../../../../element-web/apps/web/src/Modal";
import ErrorDialog from "../../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import { useRoomState } from "../../../../element-web/apps/web/src/hooks/useRoomState";
import { canPostAtRoot, canTogglePosting, powerLevelsWithPosting } from "../utils/socialChat";

interface Props {
    room: Room;
    member: RoomMember;
    isUpdating: boolean;
    startUpdating(this: void): void;
    stopUpdating(this: void): void;
}

export function PostingToggleButton({
    room,
    member,
    isUpdating,
    startUpdating,
    stopUpdating,
}: Props): JSX.Element | null {
    const state = useRoomState(room, () => ({
        shown: canTogglePosting(room, member.userId),
        canPost: canPostAtRoot(room, member.userId),
    }));
    if (!state.shown) return null;

    const onSelect = async (): Promise<void> => {
        startUpdating();
        try {
            const content = powerLevelsWithPosting(room, member.userId, !state.canPost);
            await room.client.sendStateEvent(room.roomId, EventType.RoomPowerLevels, content, "");
        } catch (e) {
            logger.warn("Couldn't change whether a member can post", e);
            Modal.createDialog(ErrorDialog, {
                title: state.canPost ? "Couldn't block them from posting" : "Couldn't let them post",
                description: e instanceof Error ? e.message : String(e),
            });
        } finally {
            stopUpdating();
        }
    };

    return (
        <MenuItem
            role="button"
            onSelect={(ev) => {
                ev.preventDefault();
                void onSelect();
            }}
            disabled={isUpdating}
            label={state.canPost ? "Block from posting" : "Allow posting"}
            kind={state.canPost ? "critical" : "primary"}
            Icon={state.canPost ? BlockIcon : CheckIcon}
        />
    );
}
