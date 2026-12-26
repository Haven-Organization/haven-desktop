/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { type IContent, type MatrixClient } from "matrix-js-sdk/src/matrix";

import { type CustomEmojiChoice } from "../components/views/emojipicker/customEmoji";
import { IMAGE_SOURCE_PACKS_KEY, buildImageSourcePacks } from "./imageSourcePacks";
import { STICKER_SHORTCODE_KEY } from "./ImagePacks";

/**
 * Haven: the content of an m.sticker event for an image from one of the user's MSC2545 packs, sent
 * to `roomId`: what the composer's Stickers tab sends (EmojiButton.tsx), and what Social posts with
 * a sticker on their attachment shelf.
 */
export function packStickerContent(client: MatrixClient, choice: CustomEmojiChoice, roomId: string): IContent {
    // The pack's own room (a favorited pack can be anywhere), not the room it's sent to.
    const packRoom = client.getRoom(choice.roomId);
    const imageSourcePacks = packRoom
        ? buildImageSourcePacks(choice.mxcUrl, packRoom, choice.stateKey, choice.shortcode, roomId)
        : {};
    // The image's description from its pack, as MSC2545 says a sticker's body should be; it's what
    // the sticker's hover tooltip shows. The shortcode only when there's none.
    const body = choice.description || choice.shortcode;
    return {
        body,
        url: choice.mxcUrl,
        info: choice.imageInfo ?? {},
        // The shortcode, for Add to Pack, only when the body isn't already it.
        ...(body !== choice.shortcode ? { [STICKER_SHORTCODE_KEY]: choice.shortcode } : {}),
        ...(Object.keys(imageSourcePacks).length > 0 ? { [IMAGE_SOURCE_PACKS_KEY]: imageSourcePacks } : {}),
    };
}
