/*
 * Social Overlay — AttachmentShelf
 *
 * The staged-attachment tile shown between a composer's textbox and its button row once a file
 * has been picked/pasted/dropped, but before the post is actually sent (see
 * src/apps/social/utils/postAttachment.ts for the state this renders, and social-actions.ts's
 * buildMediaMessageContent for the deferred upload that happens on send). One tile for now - the
 * shelf only ever holds a single pending file, or a sticker (stagedSticker.ts).
 */

import React, { type JSX } from "react";
import CloseIcon from "@vector-im/compound-design-tokens/assets/web/icons/close";
import DocumentIcon from "@vector-im/compound-design-tokens/assets/web/icons/document";
import LocationPinIcon from "@vector-im/compound-design-tokens/assets/web/icons/location-pin";
import MicOnIcon from "@vector-im/compound-design-tokens/assets/web/icons/mic-on";

import Spinner from "../../../../element-web/apps/web/src/components/views/elements/Spinner";
import { type PendingAttachment } from "../utils/postAttachment";
import { isStagedSticker } from "../utils/stagedSticker";
import { type StagedMedia } from "../utils/postEdit";
import { useMediaPreviewUrl } from "../utils/mediaPreview";

interface Props {
    /** A newly picked file, or media the post already has (see postEdit.ts). */
    attachment: PendingAttachment | StagedMedia;
    /** True while the actual upload (kicked off by hitting Send) is in flight for this file. */
    uploading: boolean;
    onRemove: () => void;
}

/** A preview image for media that's already uploaded (see mediaPreview.ts). */
function useStagedMediaPreview(media: StagedMedia | null): string | null {
    const kind = media?.kind === "image" || media?.kind === "video" ? media.kind : undefined;
    return useMediaPreviewUrl(media?.content as Record<string, any> | undefined, kind);
}

function isStagedMedia(attachment: PendingAttachment | StagedMedia): attachment is StagedMedia {
    return "kind" in attachment;
}

export function AttachmentShelf({ attachment, uploading, onRemove }: Props): JSX.Element {
    const staged = isStagedMedia(attachment) ? attachment : null;
    const stagedPreviewUrl = useStagedMediaPreview(staged);
    const file = staged ? null : (attachment as PendingAttachment).file;
    const sticker = isStagedSticker(file) ? file : null;
    const name = staged ? staged.name : (sticker?.name ?? (file as File).name);
    const previewUrl = staged ? stagedPreviewUrl : (attachment as PendingAttachment).previewUrl;
    const isVideo = !!file && !sticker && (file as File).type.startsWith("video/");
    const FallbackIcon =
        staged?.kind === "location" ? LocationPinIcon : staged?.kind === "voice" ? MicOnIcon : DocumentIcon;

    return (
        <div className="social_AttachmentShelf">
            <div className="social_AttachmentShelf_tile" title={name}>
                {previewUrl ? (
                    isVideo ? (
                        <video className="social_AttachmentShelf_preview" src={previewUrl} muted playsInline />
                    ) : (
                        <img className="social_AttachmentShelf_preview" src={previewUrl} alt={name} />
                    )
                ) : (
                    <div className="social_AttachmentShelf_filePreview">
                        <FallbackIcon className="social_AttachmentShelf_fileIcon" />
                        <span className="social_AttachmentShelf_fileName" title={name}>
                            {name}
                        </span>
                    </div>
                )}
                {uploading && (
                    <div className="social_AttachmentShelf_uploadingOverlay">
                        <Spinner size={24} />
                    </div>
                )}
                <button
                    type="button"
                    // mx_Dialog_nonDialogButton: stock's own escape hatch (_common.pcss) from the
                    // generic "any plain <button> inside .mx_Dialog gets Cancel/OK-style width:
                    // auto / padding: 7px 1.5em / margin-bottom: 5px" treatment - this tile's
                    // remove button rendered fine standalone (Feed/room composer are never inside
                    // a .mx_Dialog) but stretched and misaligned once rendered inside the pop-up
                    // Post/Reply modal without it, since that generic rule's own specificity beats
                    // .social_AttachmentShelf_remove's.
                    className="social_AttachmentShelf_remove mx_Dialog_nonDialogButton"
                    onClick={onRemove}
                    aria-label="Remove attachment"
                    title="Remove attachment"
                >
                    <CloseIcon width="14px" height="14px" />
                </button>
            </div>
        </div>
    );
}
