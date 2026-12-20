/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, type RefObject, useMemo } from "react";
import classNames from "classnames";
import { getEmojiFromUnicode } from "@matrix-org/emojibase-bindings";
import { stripSkinTone } from "@element-hq/web-shared-components";
import { Tooltip } from "@vector-im/compound-web";
import { type MatrixEvent, type Relations } from "matrix-js-sdk/src/matrix";
import { ReactionAddIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import { _t } from "../../../languageHandler";
import { RovingAccessibleButton } from "../../../accessibility/RovingTabIndex";
import { MatrixClientPeg } from "../../../MatrixClientPeg";
import { useSettingValue } from "../../../hooks/useSettings";
import {
    MENU_QUICK_REACTION_COUNT,
    getMyReactions,
    getQuickReactions,
    isMxc,
    toggleQuickReaction,
    type QuickReactionSlot,
    withSkinTone,
} from "../../../emojipicker/quickReactions";
import { packImageUrl, usePackImageUrlUpdates } from "../../../emojipicker/packImageUrl";

interface Props {
    mxEvent: MatrixEvent;
    reactions?: Relations | null;
    canSelfRedact: boolean;
    /** Opens the emoji picker, for any other reaction. */
    onReactClick(): void;
    reactButtonRef?: RefObject<HTMLButtonElement | null>;
    onFinished(): void;
}

/** An emoji's data, looked up without its skin tone (the data has the base emoji: 👍 for 👍🏻). */
function emojiData(key: string): ReturnType<typeof getEmojiFromUnicode> {
    return getEmojiFromUnicode(key) ?? getEmojiFromUnicode(stripSkinTone(key));
}

function slotLabel(slot: QuickReactionSlot): string {
    if (isMxc(slot.key)) return slot.shortcode ? `:${slot.shortcode}:` : slot.key;
    return emojiData(slot.key)?.label ?? slot.key;
}

/**
 * Haven: the first four of the user's quick reactions, as a row of round buttons at the top of a
 * message's right-click menu. Clicking one reacts with it, or takes the reaction back. The last
 * button is the menu's React option, which opens the emoji picker.
 */
export function QuickReactionsRow({
    mxEvent,
    reactions,
    canSelfRedact,
    onReactClick,
    reactButtonRef,
    onFinished,
}: Props): JSX.Element {
    const client = MatrixClientPeg.safeGet();
    const setting = useSettingValue("Haven.quickReactions");
    const skinTone = useSettingValue("Haven.emojiSkinTone");
    const room = client.getRoom(mxEvent.getRoomId()) ?? undefined;
    const slots = useMemo(
        () =>
            getQuickReactions(client, room)
                .slice(0, MENU_QUICK_REACTION_COUNT)
                .map((slot) => withSkinTone(slot, skinTone)),
        // setting: recomputes when it changes (getQuickReactions reads it)
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [client, room, setting, skinTone],
    );
    const mine = getMyReactions(client, reactions);
    usePackImageUrlUpdates();

    return (
        <div className="mx_QuickReactionsRow" role="group" aria-label="Quick reactions">
            {slots.map((slot) => {
                const label = slotLabel(slot);
                // Moving if it's animated, as in the picker.
                const imageUrl = isMxc(slot.key) ? packImageUrl(slot.key, client, 48) : undefined;
                const freeform = !imageUrl && !emojiData(slot.key);
                return (
                    <Tooltip key={slot.key} label={label}>
                        <button
                            type="button"
                            className={classNames("mx_QuickReactionsRow_button", {
                                mx_QuickReactionsRow_button_selected: !!mine[slot.key],
                                mx_QuickReactionsRow_button_freeform: freeform,
                            })}
                            aria-label={label}
                            aria-pressed={!!mine[slot.key]}
                            disabled={!!mine[slot.key] && !canSelfRedact}
                            onClick={() => {
                                toggleQuickReaction(client, mxEvent, slot, reactions, canSelfRedact, room);
                                onFinished();
                            }}
                        >
                            {imageUrl ? <img src={imageUrl} alt="" /> : <span>{slot.key}</span>}
                        </button>
                    </Tooltip>
                );
            })}
            {/* Reached with the arrow keys, like the menu's options */}
            <RovingAccessibleButton
                element="button"
                type="button"
                className="mx_QuickReactionsRow_button mx_QuickReactionsRow_button_react"
                title={_t("action|react")}
                onClick={onReactClick}
                inputRef={reactButtonRef}
            >
                <ReactionAddIcon />
            </RovingAccessibleButton>
        </div>
    );
}
