/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { EventEmitter } from "node:events";
import { type MatrixClient, MatrixEvent, Room, RoomMember } from "matrix-js-sdk/src/matrix";
import { fireEvent, render, screen, waitFor, within } from "test-utils-rtl";
import userEvent from "@testing-library/user-event";
import { clientAndSDKContextRenderOptions, stubClient, TestSDKContext } from "test-utils";

import MessagePanel from "../../../../element-web/apps/web/src/components/structures/MessagePanel";
import RoomContext, {
    type RoomContextType,
    TimelineRenderingType,
} from "../../../../element-web/apps/web/src/contexts/RoomContext";
import { ScopedRoomContextProvider } from "../../../../element-web/apps/web/src/contexts/ScopedRoomContext";
import Modal from "../../../../element-web/apps/web/src/Modal";
import { SettingLevel } from "../../../../element-web/apps/web/src/settings/SettingLevel";
import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import type ResizeNotifier from "../../../../element-web/apps/web/src/utils/ResizeNotifier";
import DMRoomMap from "../../../../element-web/apps/web/src/utils/DMRoomMap";
import { setMediaGroupExpanded } from "./mediaGroups";

const ROOM_ID = "!r:x";
const TS = new Date(2026, 1, 1, 12).getTime();

function message(id: string, content: object, sender = "@a:x"): MatrixEvent {
    const event = new MatrixEvent({
        type: "m.room.message",
        event_id: id,
        room_id: ROOM_ID,
        sender,
        origin_server_ts: TS + Number(id.slice(1)) * 1000,
        content,
    });
    event.sender = new RoomMember(ROOM_ID, sender);
    return event;
}

const picture = (n: number, extra: object = {}): MatrixEvent =>
    message(`$${n}`, {
        msgtype: "m.image",
        body: `${n}.png`,
        url: `mxc://x/${n}`,
        info: { mimetype: "image/png", w: 100, h: 100 },
        ...extra,
    });
const pictures = (count: number): MatrixEvent[] => Array.from({ length: count }, (_, i) => picture(i + 1));
const text = (n: number): MatrixEvent => message(`$${n}`, { msgtype: "m.text", body: "Hello" });

describe("Media in a row in the timeline", () => {
    let client: MatrixClient;
    let sdkContext: TestSDKContext;

    beforeEach(() => {
        client = stubClient();
        DMRoomMap.makeShared(client);
        sdkContext = new TestSDKContext();
        sdkContext._client = client;
    });

    afterEach(() => {
        setMediaGroupExpanded(pictures(20), false);
        vi.restoreAllMocks();
    });

    function renderPanel(events: MatrixEvent[], props: object = {}): HTMLElement {
        const room = new Room(ROOM_ID, client, client.getSafeUserId());
        const context = {
            ...RoomContext,
            timelineRenderingType: TimelineRenderingType.Room,
            room,
            roomId: ROOM_ID,
            showHiddenEvents: false,
        } as unknown as RoomContextType;
        return render(
            <ScopedRoomContextProvider {...context}>
                <MessagePanel
                    resizeNotifier={new EventEmitter() as unknown as ResizeNotifier}
                    callEventGroupers={new Map()}
                    room={room}
                    className="cls"
                    events={events}
                    {...props}
                />
            </ScopedRoomContextProvider>,
            clientAndSDKContextRenderOptions(client, sdkContext),
        ).container;
    }

    const tiles = (container: HTMLElement): (string | undefined)[] =>
        [...container.querySelectorAll<HTMLElement>("[data-scroll-tokens]")].map((tile) => tile.dataset.scrollTokens);
    const gridSize = (container: HTMLElement): number => container.querySelectorAll(".haven_GalleryTile").length;

    async function hoverTile(container: HTMLElement): Promise<HTMLElement> {
        const tile = container.querySelector<HTMLElement>(".mx_EventTile")!;
        // Without a real pointer nothing matches :hover, which the tile checks.
        const matches = HTMLElement.prototype.matches;
        vi.spyOn(HTMLElement.prototype, "matches").mockImplementation(function (this: HTMLElement, selector) {
            return selector === ":hover" ? this === tile : matches.call(this, selector);
        });
        await userEvent.hover(tile);
        return tile;
    }

    it("shows them as one, with every message in its scroll tokens", () => {
        const container = renderPanel([...pictures(3), text(4)]);
        expect(tiles(container)).toEqual(["$1,$2,$3", "$4"]);
        expect(gridSize(container)).toBe(3);
    });

    it("leaves a single one as it was", () => {
        const container = renderPanel([picture(1), text(2), picture(3)]);
        expect(tiles(container)).toEqual(["$1", "$2", "$3"]);
        expect(gridSize(container)).toBe(0);
    });

    it("ends the group at a caption", () => {
        const captioned = picture(3, { filename: "3.png", body: "Look" });
        expect(tiles(renderPanel([picture(1), picture(2), captioned]))).toEqual(["$1,$2", "$3"]);
    });

    it("switches to the separate messages and back", async () => {
        const container = renderPanel(pictures(2));
        await hoverTile(container);
        await userEvent.click(screen.getByRole("button", { name: "Show as separate messages" }));
        expect(tiles(container)).toEqual(["$1", "$2"]);
        await userEvent.click(screen.getByText("Collapse to gallery"));
        expect(tiles(container)).toEqual(["$1,$2"]);
    });

    it("only offers what applies to all of them", async () => {
        const container = renderPanel(pictures(3));
        const tile = await hoverTile(container);
        const buttons = within(screen.getByRole("toolbar")).getAllByRole("button");
        expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
            "Hide",
            "Show as separate messages",
        ]);

        // The menu is each picture's own, not the first's for all of them.
        fireEvent.contextMenu(tile.querySelector(".mx_EventTile_line")!);
        expect(screen.queryByRole("menu")).toBeNull();
        fireEvent.contextMenu(container.querySelectorAll(".haven_GalleryTile")[1]);
        expect(screen.getByRole("menu")).toBeInTheDocument();
    });

    it("hides all of them, and shows them again", async () => {
        const container = renderPanel(pictures(3));
        await hoverTile(container);
        await userEvent.click(screen.getByRole("button", { name: "Hide" }));
        await waitFor(() => expect(screen.getAllByRole("button", { name: "Show image" })).toHaveLength(3));
        await userEvent.click(screen.getByRole("button", { name: "Show" }));
        await waitFor(() => expect(screen.queryByRole("button", { name: "Show image" })).toBeNull());
        expect(screen.getByRole("button", { name: "Hide" })).toBeInTheDocument();
        await SettingsStore.setValue("showMediaEventIds", null, SettingLevel.DEVICE, {});
    });

    it("shows the message a link leads to on its own", () => {
        expect(tiles(renderPanel(pictures(3), { highlightedEventId: "$2" }))).toEqual(["$1", "$2", "$3"]);
    });

    it("puts the read marker after the group", () => {
        const container = renderPanel([...pictures(3), text(4)], { readMarkerEventId: "$2", readMarkerVisible: true });
        const items = [...container.querySelectorAll(".mx_RoomView_MessageList > li")];
        const marker = items.findIndex((item) => item.classList.contains("mx_MessagePanel_myReadMarker"));
        const group = items.findIndex((item) => (item as HTMLElement).dataset.scrollTokens === "$1,$2,$3");
        expect(group).toBeGreaterThanOrEqual(0);
        expect(marker).toBe(group + 1);
    });

    it("has a tile for the ones that don't fit, and opens the viewer at it", async () => {
        const createDialog = vi.spyOn(Modal, "createDialog").mockReturnValue({} as any);
        const container = renderPanel(pictures(14));
        expect(gridSize(container)).toBe(10);
        await userEvent.click(screen.getByRole("button", { name: "+5 More" }));
        expect(createDialog.mock.calls[0][1]).toMatchObject({ initialIndex: 9 });
        expect((createDialog.mock.calls[0][1] as any).items).toHaveLength(14);
    });

    it("shows a gallery message, with its caption", () => {
        const itemtypes = [1, 2].map((n) => ({ ...picture(n).getContent(), msgtype: undefined, itemtype: "m.image" }));
        const container = renderPanel([message("$1", { msgtype: "dm.filament.gallery", body: "Our trip", itemtypes })]);
        expect(gridSize(container)).toBe(2);
        expect(screen.getByText("Our trip")).toBeInTheDocument();
    });
});
