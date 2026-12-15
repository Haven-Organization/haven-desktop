/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useEffect, useMemo, useRef, useState } from "react";
import { ReactionAddIcon } from "@vector-im/compound-design-tokens/assets/web/icons";
import { IconButton, Tooltip } from "@vector-im/compound-web";

import Field from "../elements/Field";
import ContextMenu, { aboveLeftOf } from "../../structures/ContextMenu";
import { HavenEmojiPicker } from "../../../emojipicker/HavenEmojiPicker";
import { EmojiPickerWithRecents } from "../../../emojipicker/EmojiPickerWithRecents";
import { SettingsSubsection } from "./shared/SettingsSubsection";
import SettingsStore from "../../../settings/SettingsStore";
import { SettingLevel } from "../../../settings/SettingLevel";
import { useSettingValue } from "../../../hooks/useSettings";
import { useMatrixClientContext } from "../../../contexts/MatrixClientContext";
import { SDKContextClass } from "../../../contexts/SDKContextClass";
import { type CustomEmojiChoice } from "../emojipicker/customEmoji";
import {
    DEFAULT_QUICK_REACTIONS,
    MENU_QUICK_REACTION_COUNT,
    QUICK_REACTION_COUNT,
    findCustomEmojiByShortcode,
    getQuickReactions,
    withSkinTone,
    isMxc,
    type QuickReactionSlot,
    type QuickReactionsMode,
    type QuickReactionsSetting,
} from "../../../emojipicker/quickReactions";
import { packImageUrl, usePackImageUrlUpdates } from "../../../emojipicker/packImageUrl";

const MODES: Array<{ id: QuickReactionsMode; label: string }> = [
    { id: "default", label: "Default" },
    { id: "frequent", label: "Frequently Used" },
    { id: "recent", label: "Recently Used" },
    { id: "custom", label: "Custom" },
];

function save(setting: QuickReactionsSetting): void {
    void SettingsStore.setValue("Haven.quickReactions", null, SettingLevel.ACCOUNT, setting);
}

/** What a slot's text box shows: the emoji or text, or a custom emoji's `:shortcode:`. */
function slotText(slot: QuickReactionSlot | null | undefined): string {
    if (!slot) return "";
    return isMxc(slot.key) ? `:${slot.shortcode ?? ""}:` : slot.key;
}

/** One quick reaction, small, as the picker and the right-click menu show it. */
function SlotPreview({ slot }: { slot: QuickReactionSlot }): JSX.Element {
    const client = useMatrixClientContext();
    usePackImageUrlUpdates();
    if (isMxc(slot.key)) {
        // Moving if it's animated, as in the picker.
        const url = packImageUrl(slot.key, client, 48);
        return (
            <img className="mx_QuickReactionsSettings_image" src={url} alt={slotText(slot)} title={slotText(slot)} />
        );
    }
    return (
        <span className="mx_QuickReactionsSettings_emoji" title={slot.key}>
            {slot.key}
        </span>
    );
}

interface SlotEditorProps {
    index: number;
    slot: QuickReactionSlot | null;
    onChange(slot: QuickReactionSlot | null): void;
}

/** A Custom slot: a text box (an emoji, freeform text, or a custom emoji's :shortcode:) and a picker. */
function SlotEditor({ index, slot, onChange }: SlotEditorProps): JSX.Element {
    const client = useMatrixClientContext();
    const [text, setText] = useState(slotText(slot));
    const [pickerOpen, setPickerOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const customPickerDisabled = useSettingValue("Haven.disableCustomEmojiPicker");
    // The packs of the room the user has open, as its own picker would have them.
    const room = useMemo(() => {
        const roomId = SDKContextClass.instance.roomViewStore.getRoomId();
        return roomId ? (client.getRoom(roomId) ?? undefined) : undefined;
    }, [client]);

    useEffect(() => setText(slotText(slot)), [slot]);

    const commitText = (): void => {
        const value = text.trim();
        if (value === slotText(slot)) return;
        if (!value) return onChange(null);
        // ":shortcode:" naming one of the user's custom emoji is that custom emoji.
        const shortcode = /^:([^:\s]+):$/.exec(value)?.[1];
        const custom = shortcode ? findCustomEmojiByShortcode(client, room, shortcode) : undefined;
        onChange(custom ? { key: custom.mxcUrl, shortcode: custom.shortcode } : { key: value });
    };

    const onChoose = (unicode: string, custom?: CustomEmojiChoice): boolean => {
        onChange(custom ? { key: custom.mxcUrl, shortcode: custom.shortcode } : { key: unicode });
        setPickerOpen(false);
        return false; // not a use of the emoji: don't count it as one
    };

    let picker: JSX.Element | undefined;
    if (pickerOpen && buttonRef.current) {
        const onFinished = (): void => setPickerOpen(false);
        picker = (
            <ContextMenu
                {...aboveLeftOf(buttonRef.current.getBoundingClientRect())}
                onFinished={onFinished}
                managed={false}
                focusLock
            >
                {customPickerDisabled ? (
                    <EmojiPickerWithRecents onChoose={(unicode) => onChoose(unicode)} onFinished={onFinished} />
                ) : (
                    <HavenEmojiPicker onChoose={onChoose} onFinished={onFinished} room={room} allowFreeformReaction />
                )}
            </ContextMenu>
        );
    }

    return (
        <div className="mx_QuickReactionsSettings_slot">
            <span className="mx_QuickReactionsSettings_slotPreview">
                <SlotPreview slot={slot?.key ? slot : { key: DEFAULT_QUICK_REACTIONS[index] }} />
            </span>
            <Field
                id={`mx_QuickReactionsSettings_slot${index}`}
                label={`Reaction ${index + 1}`}
                placeholder={DEFAULT_QUICK_REACTIONS[index]}
                value={text}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setText(e.target.value)}
                onBlur={commitText}
                onKeyDown={(e: React.KeyboardEvent) => {
                    if (e.key === "Enter") commitText();
                }}
            />
            <Tooltip label="Choose with the emoji picker">
                <IconButton ref={buttonRef} size="32px" onClick={() => setPickerOpen(true)}>
                    <ReactionAddIcon />
                </IconButton>
            </Tooltip>
            {picker}
        </div>
    );
}

/** Settings > Emoji & Stickers: which 8 reactions are the quick reactions. */
export function QuickReactionsSettings(): JSX.Element {
    const client = useMatrixClientContext();
    const setting: QuickReactionsSetting = useSettingValue("Haven.quickReactions") ?? { mode: "default", custom: [] };
    // Recounted as recents change, for the Frequently/Recently Used preview.
    const recents = useSettingValue("recent_emoji");
    const recentKeys = useSettingValue("Haven.recentReactionKeys");
    const skinTone = useSettingValue("Haven.emojiSkinTone");
    // Shown in the user's skin tone, as the menu and picker show them (the slots keep the plain emoji).
    const current = useMemo(
        () => getQuickReactions(client).map((slot) => withSkinTone(slot, skinTone)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [client, setting, recents, recentKeys, skinTone],
    );

    const setSlot = (index: number, slot: QuickReactionSlot | null): void => {
        const custom = Array.from({ length: QUICK_REACTION_COUNT }, (_, i) => setting.custom[i] ?? null);
        custom[index] = slot;
        save({ ...setting, custom });
    };

    return (
        <SettingsSubsection
            heading="Emoji Quick Reactions"
            description={`The reactions at the bottom of the emoji picker. The first ${MENU_QUICK_REACTION_COUNT} also show at the top of a message's right-click menu.`}
        >
            <Field
                element="select"
                id="mx_QuickReactionsSettings_mode"
                label="Quick Reactions"
                value={setting.mode}
                onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                    save({ ...setting, mode: e.target.value as QuickReactionsMode })
                }
            >
                {MODES.map((mode) => (
                    <option key={mode.id} value={mode.id}>
                        {mode.label}
                    </option>
                ))}
            </Field>
            {setting.mode === "custom" ? (
                <div className="mx_QuickReactionsSettings_slots">
                    {Array.from({ length: QUICK_REACTION_COUNT }, (_, i) => (
                        <SlotEditor
                            key={i}
                            index={i}
                            slot={setting.custom[i] ?? null}
                            onChange={(s) => setSlot(i, s)}
                        />
                    ))}
                </div>
            ) : (
                <div className="mx_QuickReactionsSettings_preview" aria-label="Your quick reactions">
                    {current.map((slot) => (
                        <SlotPreview key={slot.key} slot={slot} />
                    ))}
                </div>
            )}
        </SettingsSubsection>
    );
}
