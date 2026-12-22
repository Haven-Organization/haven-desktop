/*
 * Social Overlay - PostTargetStatus
 *
 * Why a composer with a "Post to" picker has no buttons yet, or at all (postTarget.ts).
 */

import React, { type JSX } from "react";

import { cannotSendText } from "../utils/postSender";
import { type PostTarget } from "../utils/postTarget";

export function PostTargetStatus({ target }: { target: PostTarget }): JSX.Element | null {
    const { room, roomId, blocked, client, failed } = target;
    let text: string;
    if (room && blocked) text = cannotSendText(room, "post");
    else if (failed) text = "This room couldn't be loaded. Choose it again to retry, or pick another.";
    else if (roomId && !client) text = "Loading this room…";
    else return null;
    return (
        <p className="social_CannotPost" role="status">
            {text}
        </p>
    );
}
