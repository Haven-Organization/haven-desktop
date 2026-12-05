// Haven: a bridged room's details in room lists show its networks' icons rather than its spaces.

// @vitest-environment happy-dom

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "test-utils-rtl";
import { MatrixEvent, Room } from "matrix-js-sdk/src/matrix";
import { stubClient } from "test-utils";

import { RoomContextDetails } from "./RoomContextDetails";
import DMRoomMap from "../../../utils/DMRoomMap";
import { SDKContextClass } from "../../../contexts/SDKContextClass";

function bridgeEvent(stateKey: string, protocol: Record<string, string>): MatrixEvent {
    return new MatrixEvent({
        type: "m.bridge",
        state_key: stateKey,
        room_id: "!room:server",
        sender: "@bridge:server",
        event_id: `$${stateKey}`,
        content: { bridgebot: "@bridge:server", protocol },
    });
}

describe("RoomContextDetails", () => {
    const client = stubClient();
    DMRoomMap.makeShared(client);
    vi.mocked(client.mxcUrlToHttp).mockImplementation((mxc) => `https://media/${mxc.slice(6)}`);

    it("shows a bridged room's networks as icons, the name of one without an icon, then its spaces", () => {
        const room = new Room("!room:server", client, client.getSafeUserId());
        const space = new Room("!space:server", client, client.getSafeUserId());
        space.name = "Alpha";
        vi.mocked(client.getRoom).mockImplementation((roomId) => (roomId === space.roomId ? space : null));
        vi.spyOn(SDKContextClass.instance.spaceStore, "getKnownParents").mockReturnValue(new Set([space.roomId]));
        room.currentState.setStateEvents([
            bridgeEvent("ap://q", { id: "activitypub", displayname: "ActivityPub", avatar_url: "mxc://server/fedi" }),
            bridgeEvent("nostr://q", { id: "nostr", displayname: "Nostr", avatar_url: "mxc://server/nostr" }),
            bridgeEvent("irc://q", { id: "irc", displayname: "IRC" }),
        ]);
        const { container } = render(<RoomContextDetails room={room} />);
        expect(screen.getByRole("img", { name: "ActivityPub" })).toHaveAttribute("src", "https://media/server/fedi");
        expect(screen.getByRole("img", { name: "Nostr" })).toBeInTheDocument();
        expect(container.firstElementChild).toHaveTextContent("IRC Alpha");
        expect(container.firstElementChild).toHaveAttribute("aria-label", "ActivityPub, Nostr, and IRC. In Alpha.");
    });

    it("shows the spaces of a room that isn't bridged", () => {
        const room = new Room("!room:server", client, client.getSafeUserId());
        const space = new Room("!space:server", client, client.getSafeUserId());
        space.name = "Alpha";
        vi.mocked(client.getRoom).mockImplementation((roomId) => (roomId === space.roomId ? space : null));
        vi.spyOn(SDKContextClass.instance.spaceStore, "getKnownParents").mockReturnValue(new Set([space.roomId]));
        const { container } = render(<RoomContextDetails room={room} />);
        expect(container).toHaveTextContent("Alpha");
        expect(screen.queryByRole("img")).toBeNull();
    });
});
