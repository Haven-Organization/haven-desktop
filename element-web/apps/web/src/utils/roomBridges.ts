/*
 * Haven: the networks a room is bridged to, from its m.bridge state, for showing their icons
 * next to the room's name in room lists (RoomContextDetails).
 */

import { type RoomState } from "matrix-js-sdk/src/matrix";

/** The state event types a bridge describes itself with: MSC2346's m.bridge and its unstable name. */
const BRIDGE_EVENT_TYPES = ["m.bridge", "uk.half-shot.bridge"];

/** A network a room is bridged to, from the `protocol` of its m.bridge state. */
export interface BridgeProtocol {
    id: string;
    displayname: string;
    avatarUrl?: string;
}

/**
 * Haven: the networks a room is bridged to, one each, in the order their m.bridge events list them.
 * A bridge usually sends both m.bridge and uk.half-shot.bridge, so the two are merged by protocol.
 */
export function roomBridgeProtocols(state: RoomState): BridgeProtocol[] {
    const protocols = new Map<string, BridgeProtocol>();
    for (const type of BRIDGE_EVENT_TYPES) {
        for (const event of state.getStateEvents(type)) {
            const protocol = event.getContent().protocol;
            if (!protocol || typeof protocol !== "object") continue;
            const id = typeof protocol.id === "string" ? protocol.id : "";
            const displayname = typeof protocol.displayname === "string" ? protocol.displayname : "";
            const key = id || displayname;
            if (!key || protocols.has(key)) continue;
            const avatarUrl = typeof protocol.avatar_url === "string" ? protocol.avatar_url : undefined;
            protocols.set(key, { id: key, displayname: displayname || id, avatarUrl });
        }
    }
    return [...protocols.values()];
}
