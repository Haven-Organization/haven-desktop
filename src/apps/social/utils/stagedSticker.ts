/*
 * Social Overlay - stagedSticker
 *
 * A sticker on a composer's attachment shelf (postAttachment.ts), sent with the post as an
 * m.sticker event: from the emoji picker's Stickers tab (one of the user's image packs) or the
 * sticker picker widget. It takes the shelf's one place, like a file, so picking either replaces
 * the other. Typed text goes with it as its caption.
 */

import { EventType, type IContent, type MatrixClient } from "matrix-js-sdk/src/matrix";

import { type CustomEmojiChoice } from "../../../../element-web/apps/web/src/components/views/emojipicker/customEmoji";
import { type WidgetSticker } from "../../../../element-web/apps/web/src/components/views/rooms/Stickerpicker";
import { packStickerContent } from "../../../../element-web/apps/web/src/utils/packStickerContent";
import { STICKER_SHORTCODE_KEY } from "../../../../element-web/apps/web/src/utils/ImagePacks";

export interface StagedSticker {
    kind: "sticker";
    url: string;
    info: Record<string, unknown>;
    /** What it's called: its description, or its shortcode. */
    name: string;
    /** The pack image it is, for a sticker from the Stickers tab. */
    packChoice?: CustomEmojiChoice;
}

/** What a composer's shelf holds: a file, or a sticker. */
export type PostAttachmentFile = File | StagedSticker;

export function isStagedSticker(attachment: PostAttachmentFile | null | undefined): attachment is StagedSticker {
    return !!attachment && !(attachment instanceof File) && attachment.kind === "sticker";
}

export function stickerFromPack(choice: CustomEmojiChoice): StagedSticker {
    return {
        kind: "sticker",
        url: choice.mxcUrl,
        info: { ...(choice.imageInfo ?? {}) },
        name: choice.description || choice.shortcode,
        packChoice: choice,
    };
}

export function stickerFromWidget(sticker: WidgetSticker): StagedSticker {
    return {
        kind: "sticker",
        url: sticker.content.url,
        info: sticker.content.info ?? {},
        name: sticker.description || sticker.name || "Sticker",
    };
}

export const STICKER_EVENT_TYPE = EventType.Sticker;

/**
 * The m.sticker content for a staged sticker posted to `roomId`. A caption becomes its body, which
 * Social shows above it, with the sticker's own description kept as its filename.
 */
export function stagedStickerContent(
    client: MatrixClient,
    roomId: string,
    sticker: StagedSticker,
    caption: string,
): IContent {
    const content: IContent = sticker.packChoice
        ? packStickerContent(client, sticker.packChoice, roomId)
        : { body: sticker.name, url: sticker.url, info: sticker.info };
    const text = caption.trim();
    if (!text) return content;
    if (sticker.packChoice && !content[STICKER_SHORTCODE_KEY]) {
        content[STICKER_SHORTCODE_KEY] = sticker.packChoice.shortcode;
    }
    return { ...content, filename: content.body, body: text };
}
