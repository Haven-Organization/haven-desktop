/*
 * Social Overlay — RepostPreview
 *
 * A compact preview of the post being replied to / reposted — shown above the composer in the
 * reply dialog (Twitter-style "replying to" preview) and in a rounded box in the repost dialog.
 * Reused between both so the two dialogs look consistent.
 */

import React, { type JSX, useEffect, useMemo } from "react";
import { EventContentBodyView, useCreateAutoDisposedViewModel } from "@element-hq/web-shared-components";
import { type MatrixEvent } from "matrix-js-sdk/src/matrix";

import MemberAvatar from "../../../../element-web/apps/web/src/components/views/avatars/MemberAvatar";
import { EventContentBodyViewModel } from "../../../../element-web/apps/web/src/viewmodels/message-body/EventContentBodyViewModel";
import { MatrixClientPeg } from "../../../../element-web/apps/web/src/MatrixClientPeg";
import { resolvePostBody } from "../utils/postBody";
import { useMediaPreviewUrl } from "../utils/mediaPreview";
import { mediaFromMxc } from "../../../../element-web/apps/web/src/customisations/Media";
import { MSC4501_BODY_KEY } from "../utils/room-classifier";
import { postAuthorName } from "../utils/postAuthorName";
import { FormattedName } from "../../framework/formattedDisplayName/FormattedName";

interface Props {
    event: MatrixEvent;
    /** The poster's name, for an event built from a copy of a post (with no room member to name
     *  them). */
    senderName?: string;
    className?: string;
}

export function RepostPreview({ event, senderName, className }: Props): JSX.Element {
    // Haven: the author's formatted name when the post names them as the preview does.
    const author = postAuthorName(event);
    const sender = senderName || author.name;
    const senderHtml = sender === author.name ? author.html : undefined;
    // org.matrix.msc4501.social.body takes priority over stock body when filled out (see
    // postBody.ts), same as everywhere else Social shows post content.
    const content = event.getContent();
    const resolved = resolvePostBody(content);
    let body = typeof resolved.body === "string" ? resolved.body.trim() : "";
    const file = content.file as { name?: string } | undefined;
    // A picture or video is shown as a small thumbnail, so they can see what they're quoting.
    const kind = content.msgtype === "m.image" ? "image" : content.msgtype === "m.video" ? "video" : undefined;
    const thumbnail = useMediaPreviewUrl(kind ? content : undefined, kind);
    // A video without a thumbnail shows its first frame, when it isn't encrypted.
    const videoUrl =
        kind === "video" && !thumbnail && !file && typeof content.url === "string"
            ? `${mediaFromMxc(content.url).srcHttp}#t=0.1`
            : null;
    // Its body is only a caption when it isn't the file's name.
    if (kind && content[MSC4501_BODY_KEY] === undefined && body === (content.filename ?? content.body)) body = "";
    // Its words as the feed shows them, custom emoji, pills and formatting included.
    const textContent = useMemo(
        () => ({
            msgtype: "m.text",
            body,
            ...(body && resolved.format === "org.matrix.custom.html" && typeof resolved.formatted_body === "string"
                ? { format: resolved.format, formatted_body: resolved.formatted_body }
                : {}),
        }),
        [body, resolved.format, resolved.formatted_body],
    );
    const bodyVm = useCreateAutoDisposedViewModel(
        () =>
            new EventContentBodyViewModel({
                as: "div",
                includeDir: false,
                mxEvent: event,
                content: textContent,
                stripReply: true,
                linkify: true,
                renderMentionPills: true,
                client: MatrixClientPeg.safeGet(),
            }),
    );
    useEffect(() => {
        bodyVm.setEventContent(event, textContent);
    }, [event, textContent, bodyVm]);

    return (
        <div className={`social_RepostPreview${className ? ` ${className}` : ""}`}>
            <MemberAvatar
                member={event.sender}
                fallbackUserId={event.getSender()}
                overrideName={senderName}
                size="24px"
            />
            <div className="social_RepostPreview_content">
                <FormattedName name={sender} html={senderHtml} className="social_RepostPreview_sender" />
                {body && (
                    <div className="social_RepostPreview_body">
                        <EventContentBodyView vm={bodyVm} as="div" />
                    </div>
                )}
                {thumbnail ? (
                    <img className="social_RepostPreview_media" src={thumbnail} alt="" />
                ) : videoUrl ? (
                    <video className="social_RepostPreview_media" src={videoUrl} preload="metadata" muted playsInline />
                ) : kind ? (
                    <div className="social_RepostPreview_file">{content.filename ?? content.body}</div>
                ) : null}
                {!kind && file?.name && <div className="social_RepostPreview_file">📎 {file.name}</div>}
            </div>
        </div>
    );
}
