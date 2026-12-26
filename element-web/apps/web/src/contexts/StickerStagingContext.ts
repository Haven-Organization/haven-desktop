/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { createContext } from "react";

import { type CustomEmojiChoice } from "../components/views/emojipicker/customEmoji";

/**
 * Haven: set by a composer that puts a picked sticker on its attachment shelf to send with the
 * post, as Social's composers do (PostComposerButtons.tsx), instead of the Stickers tab sending it
 * straight away (EmojiButton.tsx).
 */
export const StickerStagingContext = createContext<((choice: CustomEmojiChoice) => void) | null>(null);
