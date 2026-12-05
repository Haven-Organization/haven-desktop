/*
 * Social Overlay - mediaPreview
 *
 * A small preview image for a picture or video post: its thumbnail, or the picture itself,
 * decrypted first in an encrypted room. Shared by the composer's attachment shelf (media a post
 * being edited already has) and the quote-post dialog's preview of the post being quoted.
 */

import { useEffect, useState } from "react";

import { mediaFromMxc } from "../../../../element-web/apps/web/src/customisations/Media";
import { decryptFile } from "../../../../element-web/apps/web/src/utils/DecryptFile";

/** Null while loading, and for anything without a preview image. */
export function useMediaPreviewUrl(
    content: Record<string, any> | null | undefined,
    kind: "image" | "video" | undefined,
): string | null {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        setUrl(null);
        if (!content || !kind) return;
        const info = content.info ?? {};
        const encrypted = info.thumbnail_file ?? (kind === "image" ? content.file : undefined);
        if (!encrypted) {
            const mxc = info.thumbnail_url ?? (kind === "image" ? content.url : undefined);
            if (typeof mxc === "string") setUrl(mediaFromMxc(mxc).getThumbnailOfSourceHttp(192, 192, "scale"));
            return;
        }
        let objectUrl: string | null = null;
        let canceled = false;
        decryptFile(encrypted, info.thumbnail_info ?? info)
            .then((blob) => {
                if (canceled) return;
                objectUrl = URL.createObjectURL(blob);
                setUrl(objectUrl);
            })
            .catch(() => {});
        return () => {
            canceled = true;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [content, kind]);
    return url;
}
