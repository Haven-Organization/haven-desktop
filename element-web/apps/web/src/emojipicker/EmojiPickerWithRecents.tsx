/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { useMemo } from "react";
import { EmojiPicker, type EmojiPickerProps } from "@element-hq/web-shared-components";
import * as recent from "./recent";
import { useEmojiSkinTone } from "./useEmojiSkinTone";
import { getWebRovingAction } from "../accessibility/RovingTabIndex";
import { getQuickReactions, isMxc, quickReactionsAsPickerEmoji } from "./quickReactions";
import { MatrixClientPeg } from "../MatrixClientPeg";
import { useSettingValue } from "../hooks/useSettings";

/**
 * Wrapped version of the shared-components emoji picker that passes in
 * the recent emojis from the web app's local storage (also passes in the
 * web roving actions).
 *
 * Haven: always renders with stockLayout - see EmojiPicker.tsx's own doc for that prop. This is
 * the plain, no-pack-data picker (see EmojiButton.tsx/ReactionPicker.tsx's own
 * Haven.disableCustomEmojiPicker checks, the only current callers), so it should look exactly
 * like stock Element's own picker, not carry over the vertical rail that only exists to make room
 * for pack icons/a settings button.
 */
export function EmojiPickerWithRecents({
    selectedEmojis,
    onChoose,
    onFinished,
    isEmojiDisabled,
    onFilterChange,
    belowSearch,
    onFreeformEnter,
}: Omit<EmojiPickerProps, "recentEmojis" | "onRecordRecent" | "getAction">): React.ReactNode {
    // There isn't anything for us to key the memoisation off here. This will just
    // update when the component mounts which is probably good enough.
    const recentEmojis = useMemo(() => recent.get(), []);
    const skinToneProps = useEmojiSkinTone();
    // Haven: the user's own quick reactions (Settings > Emoji & Stickers), less the custom emoji
    // this picker has no packs for.
    const quickReactionsSetting = useSettingValue("Haven.quickReactions");
    const quickReactions = useMemo(() => {
        const client = MatrixClientPeg.get();
        if (!client) return undefined;
        const slots = getQuickReactions(client).filter((slot) => !isMxc(slot.key));
        return quickReactionsAsPickerEmoji(slots, client, undefined);
    }, [quickReactionsSetting]);

    return (
        <EmojiPicker
            selectedEmojis={selectedEmojis}
            onChoose={onChoose}
            onFinished={onFinished}
            isEmojiDisabled={isEmojiDisabled}
            getAction={getWebRovingAction}
            recentEmojis={recentEmojis}
            onRecordRecent={recent.add}
            onFilterChange={onFilterChange}
            belowSearch={belowSearch}
            onFreeformEnter={onFreeformEnter}
            quickReactions={quickReactions}
            {...skinToneProps}
            stockLayout
        />
    );
}
