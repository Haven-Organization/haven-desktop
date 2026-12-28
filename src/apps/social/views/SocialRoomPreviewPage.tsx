/*
 * Social Overlay - SocialRoomPreviewPage
 *
 * Social's follow page for a profile or group opened in the regular room view, when the
 * "Social.openRoomsAsSocial" setting is on and the user's server can't read the room: it isn't in
 * it and can't peek it (peeking doesn't work over federation). Shown in place of the stock knock
 * screen (see socialPreviewFromSummary in openAsSocial.ts and RoomView.tsx), from the room's
 * public summary. Once followed, the room view shows the room's Social page (SocialRoomPage).
 *
 * The summary doesn't name a profile's owner; the history entry may (see stampSocialProfileOwner),
 * and with it the page shows the owner's formatted name from their profile.
 */

import React, { type JSX, useCallback } from "react";

import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { type ViewRoomPayload } from "../../../../element-web/apps/web/src/dispatcher/payloads/ViewRoomPayload";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { type SocialSummaryPreview } from "../utils/openAsSocial";
import { getStampedProfileOwner } from "../utils/socialHistoryOrigin";
import { SocialProfilePreview } from "./SocialProfilePreview";

interface Props {
    roomId: string;
    preview: SocialSummaryPreview;
    /** Servers to follow or knock through, from the room link. */
    via?: string[];
}

export function SocialRoomPreviewPage({ roomId, preview, via }: Props): JSX.Element {
    const client = useMatrixClientContext();
    const onFollowed = useCallback((followedRoomId: string) => {
        defaultDispatcher.dispatch<ViewRoomPayload>({
            action: Action.ViewRoom,
            room_id: followedRoomId,
            forceTimeline: false,
            metricsTrigger: undefined,
        });
    }, []);

    return (
        <main className="social_Content social_RoomPage">
            <SocialProfilePreview
                client={client}
                userId={getStampedProfileOwner(roomId) ?? ""}
                roomId={roomId}
                joinRule={preview.joinRule}
                name={preview.name}
                avatarUrl={preview.avatarUrl}
                topic={preview.topic}
                roomType={preview.roomType}
                via={via}
                onFollowed={onFollowed}
            />
        </main>
    );
}
