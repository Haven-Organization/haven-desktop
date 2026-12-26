/*
 * Social Overlay — LikeButton
 *
 * Thumbs-up icon (ThumbUpIcon - no equivalent in @vector-im/compound-design-tokens, see that file),
 * clicking toggles a quick 👍 reaction on/off (onLike decides which, based on whether this user
 * already has one — see SocialHomeView.tsx's handleLike). Always shows the current 👍 reaction
 * count next to its icon (matching Reply's own icon+count pattern) rather than relying on the
 * separate reaction-pills row (SocialReactionsRow) for that number - this button is the single
 * place that count is meant to live, so SocialReactionsRow filters 👍 out of its own pills to avoid
 * showing it twice. Any other emoji goes through the React button beside it (ReactButton.tsx).
 */

import React, { type JSX } from "react";

import { ThumbUpIcon } from "../icons/ThumbUpIcon";

interface Props {
    isLiked: boolean;
    count: number;
    onLike: () => void;
    disabled?: boolean;
}

export function LikeButton({ isLiked, count, onLike, disabled }: Props): JSX.Element {
    return (
        <button
            className={`social_EventTile_actionBtn social_LikeButton${isLiked ? " social_LikeButton--liked" : ""}`}
            onClick={onLike}
            disabled={disabled}
            aria-label={isLiked ? "Liked, click to undo" : "Like"}
            title={isLiked ? "Liked, click to undo" : "Like"}
        >
            <ThumbUpIcon className="social_LikeButton_icon" />
            {count > 0 && <span>{count}</span>}
        </button>
    );
}
