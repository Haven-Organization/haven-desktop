/*
 * Social Overlay — postAttachment
 *
 * Local "attachment shelf" state for a single composer - holds at most one picked/pasted/dropped
 * file until the whole post (caption + attachment) is actually sent as one call (see
 * social-actions.ts's buildMediaMessageContent for the deferred-upload step this feeds into).
 * Picking a new file while one is already staged replaces it - the shelf only ever holds one file
 * for now; a future m.gallery multi-file shelf would generalize this same hook rather than replace
 * it, per the one-attachment-for-now design. A sticker (stagedSticker.ts) takes the same one place,
 * so a sticker replaces a file and a file replaces a sticker.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { mediaFromMxc } from "../../../../element-web/apps/web/src/customisations/Media";
import { peekComposerDraftFile, setComposerDraftFile } from "./composerDrafts";
import { isStagedSticker, type PostAttachmentFile } from "./stagedSticker";

export interface PendingAttachment {
    file: PostAttachmentFile;
    /** Object URL for an image/video preview - null for anything else (the shelf tile falls back
     *  to a file icon + filename in that case). Revoked automatically when replaced/cleared. */
    previewUrl: string | null;
}

function createPreviewUrl(file: PostAttachmentFile): string | null {
    if (isStagedSticker(file)) return mediaFromMxc(file.url).srcHttp;
    if (file.type.startsWith("image/") || file.type.startsWith("video/")) {
        return URL.createObjectURL(file);
    }
    return null;
}

/** Only a file's preview is an object URL of its own to let go of; a sticker's is the server's. */
function revokePreviewUrl(url: string | null): void {
    if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
}

/**
 * `draftKey` (see composerDrafts.ts) keeps the staged file for the session under that key: it's
 * restored when a composer with the same key mounts again, and forgotten on clear() - which is what
 * posting calls. Without it the staged file lives only as long as this component, same as before.
 */
export function usePendingAttachment(draftKey?: string): {
    attachment: PendingAttachment | null;
    setFile: (file: PostAttachmentFile) => void;
    clear: () => void;
} {
    const [attachment, setAttachment] = useState<PendingAttachment | null>(() => {
        const file = draftKey ? peekComposerDraftFile(draftKey) : null;
        return file ? { file, previewUrl: createPreviewUrl(file) } : null;
    });
    // Mirrors attachment.previewUrl across renders so it can be revoked from the unmount cleanup
    // below without that effect depending on (and re-running for) every attachment change.
    const previewUrlRef = useRef<string | null>(attachment?.previewUrl ?? null);

    const setFile = useCallback(
        (file: PostAttachmentFile) => {
            revokePreviewUrl(previewUrlRef.current);
            const previewUrl = createPreviewUrl(file);
            previewUrlRef.current = previewUrl;
            setAttachment({ file, previewUrl });
            if (draftKey) setComposerDraftFile(draftKey, file);
        },
        [draftKey],
    );

    const clear = useCallback(() => {
        revokePreviewUrl(previewUrlRef.current);
        previewUrlRef.current = null;
        setAttachment(null);
        if (draftKey) setComposerDraftFile(draftKey, null);
    }, [draftKey]);

    useEffect(() => {
        return () => {
            revokePreviewUrl(previewUrlRef.current);
        };
    }, []);

    return { attachment, setFile, clear };
}
