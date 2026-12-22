/*
Copyright 2026 New Vector Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "test-utils-rtl";
import userEvent from "@testing-library/user-event";
import { stubClient, mkStubRoom } from "test-utils";

import FindPackDialog from "./FindPackDialog";
import * as ImagePacks from "../../../utils/ImagePacks";
import dis from "../../../dispatcher/dispatcher";
import { Action } from "../../../dispatcher/actions";

vi.mock("../../../dispatcher/dispatcher");
vi.mock("../settings/emojistickers/PackEditor", () => ({
    PackEditor: () => <div data-testid="pack-editor" />,
    PackAvatar: () => <div data-testid="pack-avatar" />,
}));

const PACK_REF = { room_id: "!pack-room:example.org", state_key: "mypack", via: ["example.org"], shortcode: "mypack" };

const PACKS = [{ ref: PACK_REF, images: [{ mxcUrl: "mxc://example.org/one", shortcode: "one" }] }];

// Haven: MSC4459's "find pack" dialog has three distinct states depending on whether the
// referenced room is joined and whether the pack is still there (packs can't truly be deleted in
// Matrix, only emptied) - each needs its own coverage, plus the favorite toggle this dialog also
// exposes once the pack is found.
describe("FindPackDialog", () => {
    let client: ReturnType<typeof stubClient>;

    beforeEach(() => {
        client = stubClient();
        vi.spyOn(ImagePacks, "isPackFavorited").mockReturnValue(false);
        vi.spyOn(ImagePacks, "getFavoritePackRefs").mockReturnValue([]);
        vi.spyOn(ImagePacks, "setFavoritePackRefs").mockResolvedValue(undefined);
    });

    it("offers to preview the room when it isn't joined", async () => {
        client.getRoom = vi.fn().mockReturnValue(null);
        const onFinished = vi.fn();
        render(<FindPackDialog packs={PACKS} onFinished={onFinished} />);

        expect(screen.getByText("You haven't joined this pack's room yet.")).toBeInTheDocument();
        await userEvent.click(screen.getByRole("button", { name: "Preview Room" }));

        expect(dis.dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                action: Action.ViewRoom,
                room_id: PACK_REF.room_id,
                should_peek: true,
            }),
        );
        expect(onFinished).toHaveBeenCalled();
    });

    it("shows a 'pack is gone' message when the room is joined but the pack is empty", () => {
        const room = mkStubRoom(PACK_REF.room_id, "Pack Room", client);
        client.getRoom = vi.fn().mockReturnValue(room);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([]);

        render(<FindPackDialog packs={PACKS} onFinished={vi.fn()} />);

        expect(screen.getByText("This pack no longer exists.")).toBeInTheDocument();
    });

    it("shows the pack row with view/favorite actions when the pack exists", async () => {
        const room = mkStubRoom(PACK_REF.room_id, "Pack Room", client);
        client.getRoom = vi.fn().mockReturnValue(room);
        const pack = {
            roomId: PACK_REF.room_id,
            stateKey: "mypack",
            content: { images: {} },
        } as unknown as ImagePacks.RoomImagePack;
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "packDisplayName").mockReturnValue("My Pack");
        vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(true);

        render(<FindPackDialog packs={PACKS} onFinished={vi.fn()} />);

        expect(screen.getByText("My Pack")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Favorite" })).toBeInTheDocument();

        await userEvent.click(screen.getByRole("button", { name: "View" }));
        expect(screen.getByTestId("pack-editor")).toBeInTheDocument();
    });

    it("toggles favorite state on click", async () => {
        const room = mkStubRoom(PACK_REF.room_id, "Pack Room", client);
        client.getRoom = vi.fn().mockReturnValue(room);
        const pack = {
            roomId: PACK_REF.room_id,
            stateKey: "mypack",
            content: { images: {} },
        } as unknown as ImagePacks.RoomImagePack;
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "packDisplayName").mockReturnValue("My Pack");
        vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);

        render(<FindPackDialog packs={PACKS} onFinished={vi.fn()} />);

        await userEvent.click(screen.getByRole("button", { name: "Favorite" }));

        expect(ImagePacks.setFavoritePackRefs).toHaveBeenCalledWith(client, [
            { roomId: PACK_REF.room_id, stateKey: PACK_REF.state_key },
        ]);
    });

    describe("with several packs", () => {
        const OTHER_REF = { room_id: "!other-room:example.org", state_key: "", via: ["example.org"], shortcode: "c" };
        const SEVERAL = [
            {
                ref: PACK_REF,
                images: [
                    { mxcUrl: "mxc://example.org/a", shortcode: "a" },
                    { mxcUrl: "mxc://example.org/b", shortcode: "b" },
                ],
            },
            { ref: OTHER_REF, images: [{ mxcUrl: "mxc://example.org/c", shortcode: "c" }] },
        ];

        function mockRooms(joined: string[]): void {
            client.getRoom = vi.fn((id) => (joined.includes(id!) ? mkStubRoom(id!, `Room ${id}`, client) : null));
            vi.spyOn(ImagePacks, "getRoomImagePacks").mockImplementation((room) => {
                const stateKey = room.roomId === PACK_REF.room_id ? PACK_REF.state_key : OTHER_REF.state_key;
                return [
                    { roomId: room.roomId, stateKey, content: { images: {} } } as unknown as ImagePacks.RoomImagePack,
                ];
            });
            vi.spyOn(ImagePacks, "packDisplayName").mockImplementation(
                (_content, stateKey) => stateKey || "Other Pack",
            );
            vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);
        }

        it("lists each pack with the emoji that came from it", () => {
            mockRooms([PACK_REF.room_id, OTHER_REF.room_id]);
            render(<FindPackDialog packs={SEVERAL} onFinished={vi.fn()} />);

            const rows = screen.getAllByRole("listitem");
            expect(rows).toHaveLength(2);
            expect(rows[0]).toHaveTextContent("2 emojis from this pack");
            expect(rows[0]).toHaveTextContent("mypack");
            expect([...rows[0].querySelectorAll("img")].map((img) => img.alt)).toEqual([":a:", ":b:"]);
            expect(rows[1]).toHaveTextContent("1 emoji from this pack");
            expect(rows[1]).toHaveTextContent("Other Pack");
        });

        it("names a room that isn't joined when the server gives its name", async () => {
            mockRooms([PACK_REF.room_id]);
            vi.mocked(client.getRoomSummary).mockResolvedValue({ name: "Emoji Room" } as any);
            render(<FindPackDialog packs={SEVERAL} onFinished={vi.fn()} />);

            expect(await screen.findByText("Emoji Room")).toBeInTheDocument();
            expect(client.getRoomSummary).toHaveBeenCalledTimes(1);
            expect(client.getRoomSummary).toHaveBeenCalledWith(OTHER_REF.room_id, OTHER_REF.via);
            expect(screen.getAllByRole("button", { name: "Preview Room" })).toHaveLength(1);
        });

        it("saves one favorite at a time, as they're all one list", async () => {
            mockRooms([PACK_REF.room_id, OTHER_REF.room_id]);
            const saving = Promise.withResolvers<void>();
            vi.mocked(ImagePacks.setFavoritePackRefs).mockReturnValue(saving.promise);
            render(<FindPackDialog packs={SEVERAL} onFinished={vi.fn()} />);

            const [first, second] = screen.getAllByRole("button", { name: "Favorite" });
            await userEvent.click(first);
            await userEvent.click(second);
            expect(ImagePacks.setFavoritePackRefs).toHaveBeenCalledTimes(1);

            await act(async () => saving.resolve());
            expect(screen.getByRole("button", { name: "Favorited" })).toBeInTheDocument();
            await userEvent.click(screen.getByRole("button", { name: "Favorite" }));
            expect(ImagePacks.setFavoritePackRefs).toHaveBeenCalledTimes(2);
        });
    });
});
