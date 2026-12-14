/*
 * Social Overlay - who may post in a profile or group (socialChat.ts's SocialPostingMode), as
 * chosen when creating one (CreateRoomDialog) and in its Security & Privacy settings.
 */

import React, { type JSX, useState } from "react";
import { EventType, type Room } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import StyledRadioGroup from "../../../../element-web/apps/web/src/components/views/elements/StyledRadioGroup";
import SettingsFieldset from "../../../../element-web/apps/web/src/components/views/settings/SettingsFieldset";
import Modal from "../../../../element-web/apps/web/src/Modal";
import ErrorDialog from "../../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import { useRoomState } from "../../../../element-web/apps/web/src/hooks/useRoomState";
import { type SocialPostingMode, socialPostingMode, withPostingMode } from "../utils/socialChat";
import { socialRoomKind } from "../utils/room-classifier";

type Kind = "profile" | "group";

function definitions(kind: Kind): { value: SocialPostingMode; label: string; description: string }[] {
    const poster = kind === "profile" ? "You and members you trust" : "Members you trust";
    return [
        {
            value: "anyone",
            label: "Anyone can post",
            description: "Every member's messages are posts.",
        },
        {
            value: "trusted",
            label: kind === "profile" ? "Only you post, others can chat" : "Only trusted members post, others can chat",
            description: `${poster} post. Everyone else's messages go to the chat, and they can still reply to posts.`,
        },
        {
            value: "closed",
            label: kind === "profile" ? "No one else can post or chat" : "Only trusted members can post or chat",
            description: `${poster} can send messages. No one else can post, chat or reply.`,
        },
    ];
}

interface RadiosProps {
    kind: Kind;
    value: SocialPostingMode | undefined;
    onChange: (mode: SocialPostingMode) => void;
    disabled?: boolean;
}

/** The choice itself, for a profile or group that's being created. */
export function SocialPostingModeRadios({ kind, value, onChange, disabled }: RadiosProps): JSX.Element {
    return (
        <StyledRadioGroup
            name="socialPostingMode"
            value={value}
            onChange={onChange}
            disabled={disabled}
            definitions={definitions(kind)}
        />
    );
}

/** The choice in an existing profile or group's settings, saved as it's changed. */
export function SocialPostingSetting({ room }: { room: Room }): JSX.Element | null {
    const kind = socialRoomKind(room);
    const mode = useRoomState(room, () => socialPostingMode(room));
    const canChange = useRoomState(room, (state) =>
        state.mayClientSendStateEvent(EventType.RoomPowerLevels, room.client),
    );
    const [saving, setSaving] = useState(false);
    if (!kind) return null;

    const onChange = async (next: SocialPostingMode): Promise<void> => {
        const current: Record<string, unknown> =
            room.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent() ?? {};
        setSaving(true);
        try {
            await room.client.sendStateEvent(
                room.roomId,
                EventType.RoomPowerLevels,
                withPostingMode(current, next),
                "",
            );
        } catch (e) {
            logger.warn("Couldn't change who can post", e);
            Modal.createDialog(ErrorDialog, {
                title: "Couldn't change who can post",
                description: e instanceof Error ? e.message : String(e),
            });
        } finally {
            setSaving(false);
        }
    };

    // Without a choice, say how the room behaves rather than ticking the nearest option.
    const unchosen =
        mode === undefined
            ? `Not chosen yet. Until you choose, ${
                  kind === "profile"
                      ? "only you and members at your power level (such as bridges posting for you) post"
                      : "every member's messages are posts"
              }.`
            : null;

    return (
        <SettingsFieldset
            legend="Who can post"
            description={
                <>
                    Trust a member from the member list to let them post. Messages from members who can't post go to the
                    chat.
                    {unchosen && <p className="social_PostingSetting_unchosen">{unchosen}</p>}
                </>
            }
        >
            <SocialPostingModeRadios
                kind={kind}
                value={mode}
                onChange={(next) => void onChange(next)}
                disabled={!canChange || saving}
            />
        </SettingsFieldset>
    );
}
