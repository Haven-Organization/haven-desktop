/*
 * Haven: MSC2545 image packs - the custom emoji (or other inline image) a right-click landed on in
 * a message's text, so its menu can offer to add that image to a pack (AddToPackDialog).
 */

import { type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { type AddToPackImage } from "../components/views/dialogs/AddToPackDialog";

// The media repository URLs a message's mxc:// images are shown from (see Linkify.ts's img
// transform): the legacy and the authenticated endpoints, download or thumbnail.
const MEDIA_URL = /\/_matrix\/(?:media\/(?:r0|v1|v3)|client\/v1\/media)\/(?:download|thumbnail)\/([^/?#]+)\/([^/?#]+)/;

/** The mxc:// URL an image shown from the media repository was made from. */
export function mxcFromMediaUrl(url: string): string | null {
    if (url.startsWith("mxc://")) return url;
    const match = MEDIA_URL.exec(url);
    return match ? `mxc://${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}` : null;
}

/**
 * The inline image `target` is, when it's one from `event`'s own content (a custom emoji in its
 * text, its own or a reposted post's), with the shortcode its alt text gives it. Null for anything
 * else: an avatar, a picture message's own image, a link preview.
 */
export function inlineImageFromTarget(target: EventTarget | null, event: MatrixEvent): AddToPackImage | null {
    if (!(target instanceof HTMLImageElement)) return null;
    const mxcUrl = mxcFromMediaUrl(target.getAttribute("src") ?? "");
    if (!mxcUrl) return null;
    // Only an image the message's HTML has (e.g. not its m.image url, which is "url", unquoted).
    const html = JSON.stringify(event.getContent());
    if (!html.includes(`src=\\"${mxcUrl}\\"`)) return null;
    const label = (target.getAttribute("alt") || target.getAttribute("title") || "").trim();
    const shortcode = label.replace(/^:|:$/g, "").trim();
    return {
        mxcUrl,
        ...(label ? { body: shortcode || label } : {}),
        ...(shortcode ? { shortcode } : {}),
        ...(target.hasAttribute("data-mx-emoticon") || /^:.+:$/.test(label) ? { usage: ["emoticon"] } : {}),
    };
}
