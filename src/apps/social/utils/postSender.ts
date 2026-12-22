/*
 * Social Overlay - which of the user's accounts posts and replies in a room
 *
 * With more than one account (framework/multiAccount/), a post goes out as the account that sends
 * in the room, like a chat message: its own account, or the one the user chose for it. When that
 * one may not post, the composer says so, or offers to choose another of the user's accounts that may
 * (PostSendAsButton). Haven never switches by itself.
 *
 * The composers with a "Post to" picker choose the account first instead (postTarget.ts).
 */

import { useEffect } from "react";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import { listAccounts } from "../../framework/multiAccount/accounts";
import { useSendersVersion } from "../../framework/multiAccount/SendAsButton";
import { findOtherSender, getSender, refreshJoinedRooms } from "../../framework/multiAccount/sendAs";
import { isProfileRoom } from "./room-classifier";
import { canPostIn, canReplyIn } from "./social-actions";

export type PostKind = "post" | "reply";

/** Whether `userId` may send a post, or a reply, in a room. */
export function canSendKind(room: Room, userId: string, kind: PostKind): boolean {
    return kind === "post" ? canPostIn(room, userId) : canReplyIn(room, userId);
}

/** Whether the account that sends in a room may post (or reply) there. */
export function senderCan(client: MatrixClient, room: Room, kind: PostKind): boolean {
    return canSendKind(room, getSender(client, room.roomId), kind);
}

/** Whether any of the user's accounts may post (or reply) in a room, if need be after choosing it. */
export function anyAccountCan(client: MatrixClient, room: Room, kind: PostKind): boolean {
    return (
        senderCan(client, room, kind) || !!findOtherSender(client, room, (userId) => canSendKind(room, userId, kind))
    );
}

/** "You can't post in this group.", for a composer whose account may not. */
export function cannotSendText(room: Room, kind: PostKind): string {
    return isProfileRoom(room) ? `You can't ${kind} on this profile.` : `You can't ${kind} in this group.`;
}

export interface ComposerPermission {
    /** The account that sends in the room may post (or reply) there. */
    allowed: boolean;
    /** It may, or another of the user's accounts may. */
    anyAccount: boolean;
}

/** What the composer for `room` (none: not allowed) may do, kept up to date as the account changes. */
export function useComposerPermission(
    client: MatrixClient,
    room: Room | null | undefined,
    kind: PostKind,
): ComposerPermission {
    useSendersVersion();
    const allowed = !!room && senderCan(client, room, kind);
    const blocked = !!room && !allowed;

    useEffect(() => {
        if (!blocked) return;
        for (const account of listAccounts()) {
            if (account.userId !== client.getUserId()) void refreshJoinedRooms(account);
        }
    }, [client, blocked]);

    return { allowed, anyAccount: allowed || (!!room && anyAccountCan(client, room, kind)) };
}
