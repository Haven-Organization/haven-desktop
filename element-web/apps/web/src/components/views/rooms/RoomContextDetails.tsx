/*
Copyright 2024 New Vector Ltd.
Copyright 2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { type Room, type RoomState } from "matrix-js-sdk/src/matrix";
import React, { type JSX, type HTMLAttributes, useMemo } from "react";
import { Tooltip } from "@vector-im/compound-web";

import { roomContextDetails } from "../../../utils/i18n-helpers";
import { type BridgeProtocol, roomBridgeProtocols } from "../../../utils/roomBridges";
import { useRoomState } from "../../../hooks/useRoomState";
import { formatList } from "../../../utils/FormattingUtils";

type Props<T extends keyof HTMLElementTagNameMap> = HTMLAttributes<T> & {
    component?: T;
    room: Room;
};

// As a string, so a room's state changing without its bridges changing doesn't re-render the row.
const bridgesKey = (state: RoomState): string => JSON.stringify(roomBridgeProtocols(state));

/** Haven: a bridged network's icon, named in its tooltip, or its name where it has no icon. */
function BridgeProtocolIcon({ room, protocol }: { room: Room; protocol: BridgeProtocol }): JSX.Element {
    const src = protocol.avatarUrl ? room.client.mxcUrlToHttp(protocol.avatarUrl, 32, 32, "crop") : null;
    if (!src) return <span className="mx_RoomContextDetails_bridgeName">{protocol.displayname}</span>;
    return (
        <Tooltip label={protocol.displayname}>
            <img className="mx_RoomContextDetails_bridgeIcon" src={src} alt={protocol.displayname} />
        </Tooltip>
    );
}

export function RoomContextDetails<T extends keyof HTMLElementTagNameMap>({
    room,
    component,
    ...other
}: Props<T>): JSX.Element {
    // Haven: a bridged room shows the networks it's bridged to before its usual details.
    const key = useRoomState(room, bridgesKey);
    const bridges = useMemo(() => JSON.parse(key) as BridgeProtocol[], [key]);
    const contextDetails = roomContextDetails(room);
    if (bridges.length) {
        const bridgeNames = formatList(bridges.map((protocol) => protocol.displayname));
        const detailsLabel = contextDetails?.ariaLabel ?? contextDetails?.details;
        return React.createElement(
            component ?? "div",
            {
                ...other,
                "aria-label": detailsLabel ? `${bridgeNames}. ${detailsLabel}` : bridgeNames,
            },
            <span key="bridges" className="mx_RoomContextDetails_bridges">
                {bridges.map((protocol) => (
                    <BridgeProtocolIcon key={protocol.id} room={room} protocol={protocol} />
                ))}
            </span>,
            contextDetails?.details ? <React.Fragment key="details"> {contextDetails.details}</React.Fragment> : null,
        );
    }

    if (contextDetails) {
        return React.createElement(
            component ?? "div",
            {
                ...other,
                "aria-label": contextDetails.ariaLabel,
            },
            [contextDetails.details],
        );
    }

    return <></>;
}
