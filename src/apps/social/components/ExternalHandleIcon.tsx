/*
 * Social Overlay — ExternalHandleIcon
 *
 * A compact icon-only rendering of an MSC4503 external handle, shown inline next to a post's
 * sender name (the main post header, and the embedded original author's name on a repost/reply
 * card) - distinct from ExternalHandleBadge.tsx, which shows the full handle text plus a link icon
 * in the RightPanel/profile-room header context. Renders nothing when there's no protocol.avatar_url
 * to show - a handle with no protocol icon has nothing worth rendering here.
 */

import React, { type JSX } from "react";
import { Tooltip } from "@vector-im/compound-web";

import { type ExternalHandle } from "../utils/liveUserProfile";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { openExternalHandleLink } from "../utils/openExternalHandleLink";

interface Props {
    externalHandle: ExternalHandle | undefined;
    className?: string;
    /**
     * Makes the icon a link to their profile on the other network, with the link as its tooltip
     * (and the handle under it, unless `handleShown` says it's already shown beside the icon).
     */
    linked?: boolean;
    handleShown?: boolean;
}

export function ExternalHandleIcon({ externalHandle, className, linked, handleShown }: Props): JSX.Element | null {
    const client = useMatrixClientContext();
    const protocol = externalHandle?.protocol;
    const avatarHttpUrl =
        protocol?.builtInIcon ??
        (protocol?.avatar_url ? client.mxcUrlToHttp(protocol.avatar_url, 16, 16, "crop") : null);
    if (!avatarHttpUrl) return null;

    const url = externalHandle!.url;
    if (linked && url) {
        return (
            <Tooltip label={url} caption={handleShown ? undefined : externalHandle!.handle}>
                <AccessibleButton
                    element="button"
                    className={
                        className ? `social_ExternalHandleIcon_link ${className}` : "social_ExternalHandleIcon_link"
                    }
                    onClick={(e) => {
                        e.stopPropagation();
                        openExternalHandleLink(url);
                    }}
                    aria-label={url}
                >
                    <img src={avatarHttpUrl} alt="" className="social_ExternalHandleIcon" />
                </AccessibleButton>
            </Tooltip>
        );
    }

    return (
        <Tooltip label={externalHandle!.handle}>
            <img
                src={avatarHttpUrl}
                alt=""
                className={className ? `social_ExternalHandleIcon ${className}` : "social_ExternalHandleIcon"}
            />
        </Tooltip>
    );
}
