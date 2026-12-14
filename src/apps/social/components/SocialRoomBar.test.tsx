// @vitest-environment happy-dom

import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "test-utils-rtl";
import { type MatrixClient, Room } from "matrix-js-sdk/src/matrix";
import { mkEvent, stubClient } from "test-utils";

import { SDKContext } from "../../../../element-web/apps/web/src/contexts/SDKContext";
import { type SDKContextClass } from "../../../../element-web/apps/web/src/contexts/SDKContextClass";
import { RightPanelPhases } from "../../../../element-web/apps/web/src/stores/right-panel/RightPanelStorePhases";
import { MSC4501_ROOM_TYPE_GROUP } from "../utils/room-classifier";
import { SocialRoomBar } from "./SocialRoomBar";

vi.mock("../utils/useRoomBanner", () => ({ useRoomBanner: () => null }));
vi.mock("../../../../element-web/apps/web/src/components/views/avatars/RoomAvatar", () => ({
    default: () => <div>avatar</div>,
}));

const ROOM = "!group:example.org";

describe("<SocialRoomBar />", () => {
    let client: MatrixClient;
    let room: Room;

    beforeEach(() => {
        client = stubClient();
        room = new Room(ROOM, client, "@me:example.org");
        room.currentState.setStateEvents([
            mkEvent({
                event: true,
                type: "m.room.create",
                user: "@me:example.org",
                room: ROOM,
                skey: "",
                content: { type: MSC4501_ROOM_TYPE_GROUP },
            }),
            mkEvent({
                event: true,
                type: "m.room.name",
                user: "@me:example.org",
                room: ROOM,
                skey: "",
                content: { name: "Dogs" },
            }),
        ]);
        room.recalculate();
    });

    const renderBar = (props: Partial<React.ComponentProps<typeof SocialRoomBar>> = {}) => {
        const onOpenRoomPanel = vi.fn();
        const onBack = vi.fn();
        render(
            <SDKContext.Provider
                value={
                    {
                        client,
                        roomNotificationStateStore: { getRoomState: () => undefined },
                    } as unknown as SDKContextClass
                }
            >
                <SocialRoomBar
                    room={room}
                    onBack={onBack}
                    collapsed={false}
                    openPhase={null}
                    notificationsOpen={false}
                    onToggleNotifications={vi.fn()}
                    onOpenRoomPanel={onOpenRoomPanel}
                    {...props}
                />
            </SDKContext.Provider>,
        );
        return { onOpenRoomPanel, onBack };
    };

    it("puts Back first, then Chat before room info, as a room's header orders them", () => {
        renderBar();
        const buttons = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
        expect(buttons[0]).toBe("Back");
        expect(buttons.indexOf("Chat")).toBeGreaterThan(0);
        expect(buttons.indexOf("Room info")).toBeGreaterThan(buttons.indexOf("Chat"));
    });

    it("opens the room's chat and info in the right panel", () => {
        const { onOpenRoomPanel, onBack } = renderBar();
        fireEvent.click(screen.getByRole("button", { name: "Chat" }));
        expect(onOpenRoomPanel).toHaveBeenCalledWith(room, RightPanelPhases.Timeline);
        fireEvent.click(screen.getByRole("button", { name: "Room info" }));
        expect(onOpenRoomPanel).toHaveBeenCalledWith(room, RightPanelPhases.RoomSummary);
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(onBack).toHaveBeenCalled();
    });

    it("shows the open card's button as active", () => {
        renderBar({ openPhase: RightPanelPhases.Timeline });
        expect(screen.getByRole("button", { name: "Chat" }).querySelector(".mx_RoomHeader_toggled")).not.toBeNull();
        expect(screen.getByRole("button", { name: "Room info" }).querySelector(".mx_RoomHeader_toggled")).toBeNull();
    });

    it("shows the room's name only once the page's own header has scrolled away", () => {
        renderBar();
        expect(screen.queryByText("Dogs")).not.toBeInTheDocument();
        renderBar({ collapsed: true });
        expect(screen.getByText("Dogs")).toBeInTheDocument();
    });
});
