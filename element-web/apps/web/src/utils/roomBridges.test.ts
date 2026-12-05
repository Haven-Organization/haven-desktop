// Haven: reading the networks a room is bridged to from its m.bridge state.

// @vitest-environment happy-dom

import { describe, it, expect } from "vitest";
import { MatrixEvent, Room } from "matrix-js-sdk/src/matrix";
import { stubClient } from "test-utils";

import { roomBridgeProtocols } from "./roomBridges";

function bridgeEvent(type: string, stateKey: string, protocol: unknown): MatrixEvent {
    return new MatrixEvent({
        type,
        state_key: stateKey,
        room_id: "!room:server",
        sender: "@bridge:server",
        event_id: `$${type}${stateKey}`,
        content: { bridgebot: "@bridge:server", protocol },
    });
}

const FEDI = { id: "activitypub", displayname: "ActivityPub", avatar_url: "mxc://server/fedi" };
const NOSTR = { id: "nostr", displayname: "Nostr", avatar_url: "mxc://server/nostr" };
const BSKY = { id: "atproto", displayname: "AT Protocol" };

describe("roomBridgeProtocols", () => {
    const client = stubClient();

    it("lists each network once, though a bridge sends both m.bridge and uk.half-shot.bridge", () => {
        const room = new Room("!room:server", client, client.getSafeUserId());
        room.currentState.setStateEvents([
            bridgeEvent("m.bridge", "ap://q", FEDI),
            bridgeEvent("m.bridge", "nostr://q", NOSTR),
            bridgeEvent("m.bridge", "atproto://q", BSKY),
            bridgeEvent("uk.half-shot.bridge", "ap://q", FEDI),
            bridgeEvent("uk.half-shot.bridge", "nostr://q", NOSTR),
            bridgeEvent("uk.half-shot.bridge", "atproto://q", BSKY),
        ]);
        expect(roomBridgeProtocols(room.currentState)).toEqual([
            { id: "activitypub", displayname: "ActivityPub", avatarUrl: "mxc://server/fedi" },
            { id: "nostr", displayname: "Nostr", avatarUrl: "mxc://server/nostr" },
            { id: "atproto", displayname: "AT Protocol", avatarUrl: undefined },
        ]);
    });

    it("skips bridge events without a protocol, and names one without a display name by its ID", () => {
        const room = new Room("!room:server", client, client.getSafeUserId());
        room.currentState.setStateEvents([
            bridgeEvent("m.bridge", "a", undefined),
            bridgeEvent("m.bridge", "b", {}),
            bridgeEvent("m.bridge", "c", { id: "irc" }),
        ]);
        expect(roomBridgeProtocols(room.currentState)).toEqual([{ id: "irc", displayname: "irc", avatarUrl: undefined }]);
    });

    it("finds nothing in a room that isn't bridged", () => {
        const room = new Room("!room:server", client, client.getSafeUserId());
        expect(roomBridgeProtocols(room.currentState)).toEqual([]);
    });
});
