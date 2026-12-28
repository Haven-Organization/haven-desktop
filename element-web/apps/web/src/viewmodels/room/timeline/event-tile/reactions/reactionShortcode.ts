/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { UnstableValue } from "matrix-js-sdk/src/NamespacedValue";

export const REACTION_SHORTCODE_KEY = new UnstableValue("shortcode", "com.beeper.reaction.shortcode");

/**
 * Haven: the fields naming a custom emoji reaction (MSC4027's "shortcode", and Beeper's, which some
 * clients and bridges read instead), both as ":name:". Empty when there's no name.
 */
export function reactionShortcodeFields(shortcode: string | undefined): Record<string, string> {
    const name = shortcode?.replace(/^:|:$/g, "");
    if (!name) return {};
    const value = `:${name}:`;
    return { [REACTION_SHORTCODE_KEY.name]: value, [REACTION_SHORTCODE_KEY.altName]: value };
}
