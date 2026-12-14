/*
 * Social Overlay — RepostDialog
 *
 * Quote-post modal: PostComposerDialog (shared dialog chrome/textarea/room-picker/composer
 * buttons — see there) plus the quoted post rendered via RepostPreview, and sending builds an
 * embedded m.social.repost_of block instead of a plain post.
 *
 * Sent with nothing written or attached, it's a plain repost to the room picked, the same as the
 * Repost button's, so it doubles as a way to choose where to repost.
 */

import React, { type JSX, useCallback } from "react";
import { type MatrixEvent, type MatrixClient } from "matrix-js-sdk/src/matrix";

import { sendRepost, type RepostContent } from "../utils/social-actions";
import { applyMarkdownAndEmote } from "../utils/socialSlashCommands";
import { PostComposerDialog } from "./PostComposerDialog";
import { RepostPreview } from "./RepostPreview";

interface Props {
    client: MatrixClient;
    /** The post being quoted. */
    reposted: RepostContent;
    /** A link to it, the body of a plain repost. */
    permalink: string;
    /** It as an event, for the preview. */
    previewEvent: MatrixEvent;
    onFinished: (sent?: boolean) => void;
}

export function RepostDialog({ client, reposted, permalink, previewEvent, onFinished }: Props): JSX.Element {
    const handleSubmit = useCallback(
        async (body: string, targetRoomId: string, file?: File): Promise<void> => {
            // Sent blank, it's a plain repost: its body is a link to the post, as the Repost button's is.
            if (!body.trim() && !file) {
                await sendRepost(client, targetRoomId, permalink, reposted);
                return;
            }
            // A quote's words get the same markdown, emote and custom emoji handling as a post's.
            // A file's caption gets it from buildMediaMessageContent.
            if (file) {
                await sendRepost(client, targetRoomId, body, reposted, file);
                return;
            }
            const formatted = applyMarkdownAndEmote(body, client, targetRoomId);
            await sendRepost(client, targetRoomId, formatted.body, reposted, undefined, formatted);
        },
        [client, reposted, permalink],
    );

    return (
        <PostComposerDialog
            client={client}
            title="Quote post"
            placeholder="Add your comment…"
            sendButtonTitle="Quote Post"
            blankSendButtonTitle="Repost"
            extraContent={<RepostPreview event={previewEvent} senderName={reposted.displayname} />}
            onSubmit={handleSubmit}
            onFinished={onFinished}
        />
    );
}
