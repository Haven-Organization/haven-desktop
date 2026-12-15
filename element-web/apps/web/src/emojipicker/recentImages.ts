/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { orderBy } from "lodash";

import SettingsStore from "../settings/SettingsStore";
import { SettingLevel } from "../settings/SettingLevel";
import { type ImagePackUsage } from "../utils/ImagePacks";
import { noteRecentReactionKey } from "./quickReactions";

/** One custom emoji or sticker, by its image, and how many times it has been picked. */
export interface RecentPackImage {
    mxc: string;
    total: number;
}

/** Custom emoji and stickers picked, most recently used first, kept apart as they're picked from
 *  different pickers. */
export type RecentPackImages = Record<ImagePackUsage, RecentPackImage[]>;

const SETTING_NAME = "Haven.recentPackImages";

/** As in recent.ts: more than are shown, so a favorite that hasn't been used for a while stays. */
const STORAGE_LIMIT = 100;

function getAll(): RecentPackImages {
    const value = SettingsStore.getValue(SETTING_NAME);
    return { emoticon: value?.emoticon ?? [], sticker: value?.sticker ?? [] };
}

/**
 * Haven: records a custom emoji or sticker picked in the picker, for its Frequently Used section.
 *
 * Kept apart from recent.ts's list (m.recent_emoji), which other Matrix clients read too and which
 * only has room for real emoji: an image's mxc URI there would show in them as text.
 */
export function add(usage: ImagePackUsage, mxc: string): void {
    if (usage === "emoticon") noteRecentReactionKey(mxc); // the Recently Used quick reactions
    const all = getAll();
    const recents = [...all[usage]];
    const i = recents.findIndex((entry) => entry.mxc === mxc);
    let entry: RecentPackImage;
    if (i >= 0) {
        [entry] = recents.splice(i, 1);
        entry = { mxc, total: entry.total + 1 };
    } else {
        entry = { mxc, total: 1 };
    }
    void SettingsStore.setValue(SETTING_NAME, null, SettingLevel.ACCOUNT, {
        ...all,
        [usage]: [entry, ...recents].slice(0, STORAGE_LIMIT),
    });
}

/** The custom emoji or stickers picked, most used first, then most recently used. */
export function get(usage: ImagePackUsage): RecentPackImage[] {
    return orderBy(getAll()[usage], "total", "desc");
}
