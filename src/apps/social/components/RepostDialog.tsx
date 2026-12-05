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
import { type MatrixEvent, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import { RoomPermalinkCreator } from "../../../../element-web/apps/web/src/utils/permalinks/Permalinks";

import { sendRepost, type RepostContent } from "../utils/social-actions";
import { PostComposerDialog } from "./PostComposerDialog";
import { RepostPreview } from "./RepostPreview";

interface Props {
    client: MatrixClient;
    repostedEvent: MatrixEvent;
    repostedRoom: Room;
    onFinished: (sent?: boolean) => void;
}

export function RepostDialog({ client, repostedEvent, repostedRoom, onFinished }: Props): JSX.Element {
    const handleSubmit = useCallback(
        async (body: string, targetRoomId: string, file?: File): Promise<void> => {
            const displayname = repostedEvent.sender?.name;
            const reposted: RepostContent = {
                event_id: repostedEvent.getId() ?? "",
                room_id: repostedRoom.roomId,
                sender: repostedEvent.getSender() ?? "",
                ...(displayname ? { displayname } : {}),
                content: repostedEvent.getContent(),
            };
            let text = body;
            if (!body.trim() && !file) {
                // A plain repost: its body is a link to the post, as the Repost button's is.
                const permalinks = new RoomPermalinkCreator(repostedRoom);
                permalinks.load();
                text = permalinks.forEvent(reposted.event_id);
            }
            await sendRepost(client, targetRoomId, text, reposted, file);
        },
        [client, repostedEvent, repostedRoom],
    );

    return (
        <PostComposerDialog
            client={client}
            title="Quote post"
            placeholder="Add your comment…"
            sendButtonTitle="Quote Post"
            blankSendButtonTitle="Repost"
            extraContent={<RepostPreview event={repostedEvent} />}
            onSubmit={handleSubmit}
            onFinished={onFinished}
        />
    );
}
