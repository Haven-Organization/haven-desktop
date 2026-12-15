/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import {
    EventType,
    RelationType,
    type MatrixClient,
    type MatrixEvent,
    type Relations,
    type Room,
} from "matrix-js-sdk/src/matrix";

import { getEmojiFromUnicode } from "@matrix-org/emojibase-bindings";
import { type PickerEmoji } from "@element-hq/web-shared-components";

import SettingsStore from "../settings/SettingsStore";
import { mediaFromMxc } from "../customisations/Media";
import { SettingLevel } from "../settings/SettingLevel";
import * as recent from "./recent";
import * as recentImages from "./recentImages";
import {
    getAllJoinedRoomPacks,
    getEmoticonPacks,
    getFavoritePacks,
    imagesForUsage,
    packDisplayName,
    type RoomImagePack,
} from "../utils/ImagePacks";
import { type CustomEmojiChoice, isCustomEmoji, makeCustomEmoji } from "../components/views/emojipicker/customEmoji";
import { REACTION_SHORTCODE_KEY } from "../viewmodels/room/timeline/event-tile/reactions/reactionShortcode";
import { IMAGE_SOURCE_PACKS_KEY, buildImageSourcePacks } from "../utils/imageSourcePacks";
import { applySkinTone, type EmojiSkinTone, stripSkinTone } from "@element-hq/web-shared-components";

/**
 * Haven: the user's quick reactions - the row at the bottom of the emoji picker, and (the first
 * four) the row at the top of a message's right-click menu. Chosen in Settings > Emoji & Stickers.
 */

export type QuickReactionsMode = "default" | "frequent" | "recent" | "custom";

/**
 * One quick reaction. `key` is the reaction's m.relates_to key: an emoji, freeform text, or (a
 * custom emoji) its mxc:// URI, with its shortcode.
 */
export type QuickReactionSlot = {
    key: string;
    shortcode?: string;
};

// (Types, not interfaces: a setting's value needs an implicit index signature.)
export type QuickReactionsSetting = {
    mode: QuickReactionsMode;
    /** The Custom mode's slots, in order. An empty or missing slot uses that slot's default. */
    custom: Array<QuickReactionSlot | null>;
};

export const QUICK_REACTION_COUNT = 8;
/** How many of them a message's right-click menu shows. */
export const MENU_QUICK_REACTION_COUNT = 4;

// NB. The variation-selector heart, as per the spec (and the stock quick reactions).
export const DEFAULT_QUICK_REACTIONS = ["👍", "👎", "😄", "🎉", "😕", "❤️", "🚀", "👀"];

const RECENT_KEYS_SETTING = "Haven.recentReactionKeys";
const RECENT_KEYS_LIMIT = 32;

export function isMxc(key: string): boolean {
    return key.startsWith("mxc://");
}

/** Records a reaction (or emoji) the user picked, for the Recently Used quick reactions. */
export function noteRecentReactionKey(key: string): void {
    const stored = SettingsStore.getValue(RECENT_KEYS_SETTING);
    const keys: string[] = Array.isArray(stored) ? stored : [];
    if (keys[0] === key) return;
    void SettingsStore.setValue(
        RECENT_KEYS_SETTING,
        null,
        SettingLevel.ACCOUNT,
        [key, ...keys.filter((k) => k !== key)].slice(0, RECENT_KEYS_LIMIT),
    );
}

/** A custom emoji found in one of the user's packs. */
export interface ResolvedCustomEmoji {
    shortcode: string;
    mxcUrl: string;
    pack: RoomImagePack;
    body?: string;
    info?: CustomEmojiChoice["imageInfo"];
}

/**
 * Looks up custom emoji by mxc URI in the packs the user can use: the room's own (and its spaces'
 * and the user's favorites, as the picker has them), then every pack of every joined room.
 */
export function makeCustomEmojiResolver(
    client: MatrixClient,
    room?: Room,
): (mxcUrl: string) => ResolvedCustomEmoji | undefined {
    let index: Map<string, ResolvedCustomEmoji> | undefined;
    return (mxcUrl) => {
        if (!index) {
            index = new Map();
            const packs = [
                ...(room ? getEmoticonPacks(room, "emoticon") : getFavoritePacks(client)),
                ...getAllJoinedRoomPacks(client),
            ];
            for (const pack of packs) {
                for (const { shortcode, image } of imagesForUsage(pack, "emoticon")) {
                    if (!index.has(image.url)) {
                        index.set(image.url, {
                            shortcode,
                            mxcUrl: image.url,
                            pack,
                            body: image.body,
                            info: image.info,
                        });
                    }
                }
            }
        }
        return index.get(mxcUrl);
    };
}

/** A custom emoji by its shortcode (without colons), in the same packs as makeCustomEmojiResolver. */
export function findCustomEmojiByShortcode(
    client: MatrixClient,
    room: Room | undefined,
    shortcode: string,
): ResolvedCustomEmoji | undefined {
    const packs = [
        ...(room ? getEmoticonPacks(room, "emoticon") : getFavoritePacks(client)),
        ...getAllJoinedRoomPacks(client),
    ];
    for (const pack of packs) {
        const image = imagesForUsage(pack, "emoticon").find((entry) => entry.shortcode === shortcode);
        if (image) {
            return { shortcode, mxcUrl: image.image.url, pack, body: image.image.body, info: image.image.info };
        }
    }
    return undefined;
}

/** `key`'s emoji without its skin tone, if that's a known emoji; else `key` itself (freeform text). */
function baseEmojiKey(key: string): string {
    const base = stripSkinTone(key);
    return base !== key && getEmojiFromUnicode(base) ? base : key;
}

/** The 8 quick reactions, for the user's chosen mode. Short lists are filled with the defaults. */
export function getQuickReactions(client: MatrixClient, room?: Room): QuickReactionSlot[] {
    const setting: QuickReactionsSetting = SettingsStore.getValue("Haven.quickReactions") ?? {
        mode: "default",
        custom: [],
    };
    const resolve = makeCustomEmojiResolver(client, room);
    const slotFor = (key: string): QuickReactionSlot | undefined => {
        // A skin-toned emoji used before counts as its base emoji, shown in the user's own tone
        // (withSkinTone), so it isn't listed twice in two tones.
        if (!isMxc(key)) return { key: getEmojiFromUnicode(key) ? key : baseEmojiKey(key) };
        const custom = resolve(key);
        return custom ? { key, shortcode: custom.shortcode } : undefined;
    };

    let slots: QuickReactionSlot[] = [];
    switch (setting.mode) {
        case "custom":
            return DEFAULT_QUICK_REACTIONS.map((key, i) => {
                const slot = setting.custom[i];
                return slot?.key?.trim() ? slot : { key };
            });
        case "frequent": {
            // Emoji and custom emoji together, most used first, as the picker's Frequently Used.
            const counted = [
                ...recent.getEntries(100).map(({ emoji, total }) => ({ key: emoji, total })),
                ...recentImages.get("emoticon").map(({ mxc, total }) => ({ key: mxc, total })),
            ].sort((a, b) => b.total - a.total);
            slots = counted.flatMap(({ key }) => slotFor(key) ?? []);
            break;
        }
        case "recent": {
            // What was picked since this was recorded, then the emoji list's own order (most
            // recently used first) for anything older.
            const stored = SettingsStore.getValue(RECENT_KEYS_SETTING);
            const keys: string[] = Array.isArray(stored) ? stored : [];
            slots = [...keys, ...(SettingsStore.getValue("recent_emoji") ?? []).map((e) => e.emoji)].flatMap(
                (key) => slotFor(key) ?? [],
            );
            break;
        }
        default:
            break;
    }

    const result: QuickReactionSlot[] = [];
    const seen = new Set<string>();
    for (const slot of [...slots, ...DEFAULT_QUICK_REACTIONS.map((key) => ({ key }))]) {
        if (seen.has(slot.key)) continue;
        seen.add(slot.key);
        result.push(slot);
        if (result.length === QUICK_REACTION_COUNT) break;
    }
    return result;
}

/** The user's own (unredacted) reactions to an event, by key, with their event IDs. */
export function getMyReactions(client: MatrixClient, reactions?: Relations | null): Record<string, string> {
    const mine = reactions?.getAnnotationsBySender()?.[client.getSafeUserId()];
    return Object.fromEntries(
        [...(mine ?? [])]
            .filter((event) => !event.isRedacted())
            .map((event) => [event.getRelation()?.key, event.getId()]),
    );
}

/**
 * Reacts to `mxEvent` with a quick reaction, or takes the reaction back if the user already
 * reacted with it (as the reaction picker does). Returns whether a reaction was sent.
 */
export function toggleQuickReaction(
    client: MatrixClient,
    mxEvent: MatrixEvent,
    slot: QuickReactionSlot,
    reactions: Relations | null | undefined,
    canSelfRedact: boolean,
    room?: Room,
): boolean {
    const roomId = mxEvent.getRoomId()!;
    const mine = getMyReactions(client, reactions);
    if (mine[slot.key]) {
        if (!mxEvent.isRedacted() && canSelfRedact) void client.redactEvent(roomId, mine[slot.key]);
        return false;
    }

    let extra: Record<string, unknown> = {};
    if (isMxc(slot.key)) {
        const custom = makeCustomEmojiResolver(client, room)(slot.key);
        const shortcode = custom?.shortcode ?? slot.shortcode;
        const sourceRoom = custom ? client.getRoom(custom.pack.roomId) : null;
        const sourcePacks =
            custom && sourceRoom
                ? buildImageSourcePacks(custom.mxcUrl, sourceRoom, custom.pack.stateKey, custom.shortcode, roomId)
                : {};
        extra = {
            ...(shortcode ? { [REACTION_SHORTCODE_KEY.name]: `:${shortcode}:` } : {}),
            ...(Object.keys(sourcePacks).length ? { [IMAGE_SOURCE_PACKS_KEY]: sourcePacks } : {}),
        };
        recentImages.add("emoticon", slot.key);
    } else {
        recent.add(slot.key);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    void client.sendEvent(roomId, EventType.Reaction, {
        "m.relates_to": { rel_type: RelationType.Annotation, event_id: mxEvent.getId()!, key: slot.key },
        ...extra,
    } as any);
    return true;
}

/** A pack's name, for a custom emoji's tooltip. */
export function customEmojiPackName(custom: ResolvedCustomEmoji): string {
    return packDisplayName(custom.pack.content, custom.pack.stateKey);
}

/**
 * The quick reactions as the emoji picker shows them: emoji, freeform text, and custom emoji
 * (images). A custom emoji the picker already has from its packs is reused as it is there, so
 * picking it works the same as in the grid.
 */
export function quickReactionsAsPickerEmoji(
    slots: QuickReactionSlot[],
    client: MatrixClient,
    room: Room | undefined,
    pickerImages: PickerEmoji[] = [],
): PickerEmoji[] {
    const pickerByMxc = new Map<string, PickerEmoji>();
    for (const emoji of pickerImages) {
        if (isCustomEmoji(emoji) && !pickerByMxc.has(emoji.mxcUrl)) pickerByMxc.set(emoji.mxcUrl, emoji);
    }
    const resolve = makeCustomEmojiResolver(client, room);
    return slots.flatMap((slot): PickerEmoji[] => {
        if (isMxc(slot.key)) {
            const known = pickerByMxc.get(slot.key);
            if (known) return [known];
            const custom = resolve(slot.key);
            const shortcode = custom?.shortcode ?? slot.shortcode;
            if (!shortcode) return [];
            const emoji = makeCustomEmoji(
                shortcode,
                slot.key,
                custom ? customEmojiPackName(custom) : "",
                custom?.pack.roomId ?? "",
                custom?.pack.stateKey ?? "",
                custom?.info,
                custom?.body,
            ) as unknown as PickerEmoji;
            const media = mediaFromMxc(slot.key, client);
            emoji.imageUrl = media.srcHttp ?? undefined;
            return emoji.imageUrl ? [emoji] : [];
        }
        // A skin-toned emoji (a custom slot's) as its base emoji: the picker adds the user's tone.
        const known = getEmojiFromUnicode(slot.key) ?? getEmojiFromUnicode(baseEmojiKey(slot.key));
        if (known) return [known as PickerEmoji];
        return [
            {
                unicode: slot.key,
                label: slot.key,
                shortcodes: [slot.key],
                hexcode: `freeform-${slot.key}`,
                isFreeform: true,
            } as unknown as PickerEmoji,
        ];
    });
}

/** A unicode emoji in the user's skin tone (as the picker shows and sends it); others unchanged. */
export function withSkinTone(slot: QuickReactionSlot, tone: EmojiSkinTone): QuickReactionSlot {
    if (isMxc(slot.key)) return slot;
    const emoji = getEmojiFromUnicode(slot.key);
    if (!emoji || tone === "none") return slot;
    const toned = applySkinTone(emoji, tone).unicode;
    // Only when a tone was applied: otherwise the emoji's data form can differ from the key (an
    // added variation selector), which would stop it matching reactions already sent with the key.
    return /[\u{1F3FB}-\u{1F3FF}]/u.test(toned) ? { ...slot, key: toned } : slot;
}
