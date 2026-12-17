/*
Copyright 2026 Element Creations Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "test-utils-rtl";
import userEvent from "@testing-library/user-event";
import { stubClient, mkStubRoom } from "test-utils";

import { HavenEmojiPicker } from "./HavenEmojiPicker";
import { makeCustomEmoji } from "../components/views/emojipicker/customEmoji";
import * as ImagePacks from "../utils/ImagePacks";
import * as animCache from "../utils/PackImageAnimationCache";
import * as animatedThumbnailSupport from "../utils/AnimatedThumbnailSupport";
import { consumePendingManagePackStateKey } from "../utils/pendingManagePack";
import dis from "../dispatcher/dispatcher";
import { Action } from "../dispatcher/actions";
import * as recent from "./recent";
import * as recentImages from "./recentImages";
import SettingsStore from "../settings/SettingsStore";
import { SpaceSettingsTab } from "../components/views/dialogs/SpaceSettingsDialog";

vi.mock("../dispatcher/dispatcher");

let capturedProps: any;
vi.mock("@element-hq/web-shared-components", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@element-hq/web-shared-components")>();
    return {
        ...actual,
        EmojiPicker: (props: any) => {
            capturedProps = props;
            return <div data-testid="shared-emoji-picker">{props.belowSearch}</div>;
        },
    };
});

function makePack(overrides: Partial<ImagePacks.RoomImagePack> = {}): ImagePacks.RoomImagePack {
    return {
        roomId: "!pack-room:example.org",
        stateKey: "packA",
        content: { pack: { display_name: "Party Pack" }, images: {} },
        ...overrides,
    } as unknown as ImagePacks.RoomImagePack;
}

// Haven: this is the wiring layer between the shared-components picker (which only knows a generic
// "extra categories with an image URL" shape) and this app's own MSC2545 image packs / MSC4459
// custom reactions - covers building pack categories for both emoji and sticker mode, the
// zero-packs empty states (each with its own manage-pack/settings links), disableCustomEmoji
// hiding packs, and translating a chosen pack emoji back into a CustomEmojiChoice.
describe("HavenEmojiPicker", () => {
    let client: ReturnType<typeof stubClient>;

    beforeEach(() => {
        vi.restoreAllMocks();
        capturedProps = undefined;
        client = stubClient();
        vi.spyOn(animCache, "useAnimatedImageCacheVersion").mockReturnValue(0);
        vi.spyOn(animCache, "getCachedPackImageAnimated").mockReturnValue(false);
        vi.spyOn(animCache, "ensurePackImageAnimatedChecked").mockImplementation(() => {});
        vi.spyOn(animatedThumbnailSupport, "useAnimatedThumbnailSupportVersion").mockReturnValue(0);
        vi.spyOn(animatedThumbnailSupport, "getCachedAnimatedThumbnailSupport").mockReturnValue(undefined);
        vi.spyOn(animatedThumbnailSupport, "ensureAnimatedThumbnailSupportChecked").mockImplementation(() => {});
        vi.spyOn(animatedThumbnailSupport, "getCachedAnimatedThumbnail").mockReturnValue(undefined);
        vi.spyOn(animatedThumbnailSupport, "ensureAnimatedThumbnailChecked").mockImplementation(() => {});
    });

    it("builds one extra category per emoticon pack, with images resolved via imagesForUsage", () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        const pack = makePack();
        vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(true);
        vi.spyOn(ImagePacks, "packDisplayName").mockReturnValue("Party Pack");
        vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);
        vi.spyOn(ImagePacks, "imagesForUsage").mockReturnValue([
            { shortcode: "tada", image: { url: "mxc://example.org/tada", body: "tada" } } as never,
        ]);

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);

        expect(capturedProps.extraCategories).toHaveLength(1);
        const category = capturedProps.extraCategories[0];
        expect(category.id).toBe(`pack:${pack.roomId}:${pack.stateKey}`);
        expect(category.name).toBe("Party Pack");
        expect(category.manageRoomId).toBe(pack.roomId);
        expect(category.manageStateKey).toBe(pack.stateKey);

        const items = capturedProps.dataByExtraCategory[category.id];
        expect(items).toHaveLength(1);
        expect(items[0].shortcodes).toEqual(["tada"]);
    });

    describe("grouping by room", () => {
        function setUpTwoRooms(): { room: ReturnType<typeof mkStubRoom>; other: ReturnType<typeof mkStubRoom> } {
            const room = mkStubRoom("!room:example.org", "Room", client);
            const other = mkStubRoom("!other:example.org", "Other Room", client);
            vi.mocked(client.getRoom).mockImplementation((id) =>
                id === room.roomId ? room : id === other.roomId ? other : null,
            );
            // Room A's packs are split up by Other Room's in the order getEmoticonPacks gives
            vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([
                makePack({ roomId: room.roomId, stateKey: "a1" }),
                makePack({ roomId: other.roomId, stateKey: "b" }),
                makePack({ roomId: room.roomId, stateKey: "a2" }),
            ]);
            vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([makePack()]);
            vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(false);
            vi.spyOn(ImagePacks, "packDisplayName").mockImplementation((_content, stateKey) => `Pack ${stateKey}`);
            vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);
            vi.spyOn(ImagePacks, "imagesForUsage").mockReturnValue([]);
            return { room, other };
        }

        it("puts each room's packs together under one rail group by default", () => {
            const { room, other } = setUpTwoRooms();

            render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);

            const categories = capturedProps.extraCategories;
            expect(categories.map((c: any) => c.name)).toEqual(["Pack a1", "Pack a2", "Pack b"]);
            expect(categories.map((c: any) => c.railGroup?.id)).toEqual([room.roomId, room.roomId, other.roomId]);
            expect(categories[2].railGroup.name).toBe("Other Room");
            expect(categories[2].headerIconTitle).toBe("Other Room");
        });

        it("keeps one rail button per pack when set to group by pack", () => {
            const { room } = setUpTwoRooms();
            const realGetValue = SettingsStore.getValue;
            vi.spyOn(SettingsStore, "getValue").mockImplementation((name: string, ...rest: any[]) =>
                name === "Haven.emojiPickerGrouping"
                    ? "pack"
                    : (realGetValue as any).call(SettingsStore, name, ...rest),
            );

            render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);

            const categories = capturedProps.extraCategories;
            expect(categories.map((c: any) => c.name)).toEqual(["Pack a1", "Pack b", "Pack a2"]);
            expect(categories.every((c: any) => c.railGroup === undefined)).toBe(true);
        });

        it("opens a pack's room settings on that pack when its name is clicked", () => {
            const { room, other } = setUpTwoRooms();
            const onFinished = vi.fn();

            render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={onFinished} room={room} />);
            capturedProps.extraCategories[2].onNameClick();

            expect(onFinished).toHaveBeenCalled();
            expect(consumePendingManagePackStateKey()).toBe("b");
            expect(dis.dispatch).toHaveBeenCalledWith(expect.objectContaining({ room_id: other.roomId }));
        });

        it("opens a space's pack in the space's settings, on its Emoji & Stickers tab", async () => {
            const { room, other } = setUpTwoRooms();
            vi.spyOn(other, "isSpaceRoom").mockReturnValue(true);

            render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);
            capturedProps.extraCategories[2].onNameClick();

            await waitFor(() =>
                expect(dis.dispatch).toHaveBeenCalledWith(
                    expect.objectContaining({
                        action: Action.OpenSpaceSettings,
                        space: other,
                        initialTabId: SpaceSettingsTab.EmojiStickers,
                    }),
                ),
            );
            expect(consumePendingManagePackStateKey()).toBe("b");
        });
    });

    it("falls back to the full-original image for an animated pack image when animated-thumbnail support is unconfirmed", () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        const pack = makePack();
        vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(true);
        vi.spyOn(ImagePacks, "packDisplayName").mockReturnValue("Party Pack");
        vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);
        vi.spyOn(ImagePacks, "imagesForUsage").mockReturnValue([
            { shortcode: "wobble", image: { url: "mxc://example.org/wobble", body: "wobble" } } as never,
        ]);
        vi.spyOn(animCache, "getCachedPackImageAnimated").mockReturnValue(true);
        const ensureChecked = vi.spyOn(animatedThumbnailSupport, "ensureAnimatedThumbnailSupportChecked");

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);

        const category = capturedProps.extraCategories[0];
        const items = capturedProps.dataByExtraCategory[category.id];
        expect(items[0].imageUrl).toBe("http://this.is.a.url/example.org/wobble");
        expect(ensureChecked).toHaveBeenCalledWith("mxc://example.org/wobble", client);
    });

    it("uses a small animated thumbnail for an animated pack image once this homeserver's own support is confirmed", () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        const pack = makePack();
        vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(true);
        vi.spyOn(ImagePacks, "packDisplayName").mockReturnValue("Party Pack");
        vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);
        vi.spyOn(ImagePacks, "imagesForUsage").mockReturnValue([
            { shortcode: "wobble", image: { url: "mxc://example.org/wobble", body: "wobble" } } as never,
        ]);
        vi.spyOn(animCache, "getCachedPackImageAnimated").mockReturnValue(true);
        vi.spyOn(animatedThumbnailSupport, "getCachedAnimatedThumbnailSupport").mockReturnValue(true);

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);

        const category = capturedProps.extraCategories[0];
        const items = capturedProps.dataByExtraCategory[category.id];
        expect(items[0].imageUrl).toContain("animated=true");
        expect(items[0].imageUrl).not.toBe("http://this.is.a.url/example.org/wobble");
    });

    it("shows the original of an animated pack image whose own thumbnail turned out to be a still", () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        const pack = makePack();
        vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(true);
        vi.spyOn(ImagePacks, "packDisplayName").mockReturnValue("Party Pack");
        vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);
        vi.spyOn(ImagePacks, "imagesForUsage").mockReturnValue([
            { shortcode: "wobble", image: { url: "mxc://example.org/wobble", body: "wobble" } } as never,
        ]);
        vi.spyOn(animCache, "getCachedPackImageAnimated").mockReturnValue(true);
        vi.spyOn(animatedThumbnailSupport, "getCachedAnimatedThumbnailSupport").mockReturnValue(true);
        vi.spyOn(animatedThumbnailSupport, "getCachedAnimatedThumbnail").mockReturnValue(false);

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);

        const category = capturedProps.extraCategories[0];
        const items = capturedProps.dataByExtraCategory[category.id];
        expect(items[0].imageUrl).toBe("http://this.is.a.url/example.org/wobble");
    });

    it("offers a create-pack empty-state category in emoji mode when the room has no packs but is manageable", () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(true);

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);

        expect(capturedProps.extraCategories).toHaveLength(1);
        expect(capturedProps.extraCategories[0].id).toBe(`pack-create:${room.roomId}`);
        expect(capturedProps.dataByExtraCategory[`pack-create:${room.roomId}`]).toEqual([]);
    });

    it("hides pack categories entirely when disableCustomEmoji is set (emoji mode only)", () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        const getEmoticonPacks = vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([makePack()]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([makePack()]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(false);

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} disableCustomEmoji />);

        expect(capturedProps.extraCategories).toEqual([]);
        expect(getEmoticonPacks).not.toHaveBeenCalled();
    });

    it("uses sticker packs as stickerCategories in sticker mode, not extraCategories", () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        const pack = makePack();
        vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([pack]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(true);
        vi.spyOn(ImagePacks, "packDisplayName").mockReturnValue("Party Pack");
        vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);
        vi.spyOn(ImagePacks, "imagesForUsage").mockReturnValue([]);

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} mode="sticker" />);

        expect(capturedProps.extraCategories).toBeUndefined();
        expect(capturedProps.stickerCategories).toHaveLength(1);
        expect(capturedProps.stickerCategories[0].id).toBe(`pack:${pack.roomId}:${pack.stateKey}`);
    });

    it("synthesizes a no-stickers empty state in sticker mode when the room has zero sticker packs", () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(false);

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} mode="sticker" />);

        expect(capturedProps.stickerCategories).toHaveLength(1);
        expect(capturedProps.stickerCategories[0].isEmptyState).toBe(true);
        expect(capturedProps.dataByStickerCategory[capturedProps.stickerCategories[0].id]).toEqual([]);
    });

    describe("frequently used", () => {
        function setUpPack(shortcodes: string[]): ReturnType<typeof mkStubRoom> {
            const room = mkStubRoom("!room:example.org", "Room", client);
            const pack = makePack();
            vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([pack]);
            vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([pack]);
            vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(false);
            vi.spyOn(ImagePacks, "packDisplayName").mockReturnValue("Party Pack");
            vi.spyOn(ImagePacks, "getPackAvatarMxc").mockReturnValue(undefined);
            vi.spyOn(ImagePacks, "imagesForUsage").mockReturnValue(
                shortcodes.map((shortcode) => ({
                    shortcode,
                    image: { url: `mxc://example.org/${shortcode}` },
                })) as never,
            );
            return room;
        }

        function recentLabels(): string[] {
            return capturedProps.recentEmojis.map((entry: any) =>
                typeof entry === "string" ? entry : entry.shortcodes[0],
            );
        }

        it("counts custom emoji alongside unicode emoji, most used first", () => {
            const room = setUpPack(["cat", "dog"]);
            vi.spyOn(recent, "getEntries").mockReturnValue([
                { emoji: "👍", total: 5 },
                { emoji: "😀", total: 2 },
            ]);
            const getImages = vi.spyOn(recentImages, "get").mockReturnValue([
                { mxc: "mxc://example.org/dog", total: 7 },
                { mxc: "mxc://example.org/cat", total: 2 },
                { mxc: "mxc://example.org/gone", total: 9 },
            ]);

            render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);

            expect(getImages).toHaveBeenCalledWith("emoticon");
            // An image from a pack the picker doesn't have isn't shown; a tie goes to the unicode emoji.
            expect(recentLabels()).toEqual(["dog", "👍", "😀", "cat"]);
        });

        it("records a custom emoji picked", () => {
            const room = setUpPack(["cat"]);
            const add = vi.spyOn(recentImages, "add").mockImplementation(() => {});
            render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} />);

            capturedProps.onRecordRecentImage(
                makeCustomEmoji("cat", "mxc://example.org/cat", "Party Pack", "!room:example.org", "packA"),
            );
            expect(add).toHaveBeenCalledWith("emoticon", "mxc://example.org/cat");
        });

        it("shows the stickers picked most in the sticker picker, without unicode emoji", () => {
            const room = setUpPack(["cat", "dog"]);
            vi.spyOn(recent, "getEntries").mockReturnValue([{ emoji: "👍", total: 50 }]);
            const getImages = vi
                .spyOn(recentImages, "get")
                .mockReturnValue([{ mxc: "mxc://example.org/cat", total: 3 }]);
            const add = vi.spyOn(recentImages, "add").mockImplementation(() => {});

            render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} room={room} mode="sticker" />);

            expect(getImages).toHaveBeenCalledWith("sticker");
            expect(recentLabels()).toEqual(["cat"]);
            capturedProps.onRecordRecentImage(
                makeCustomEmoji("dog", "mxc://example.org/dog", "Party Pack", "!room:example.org", "packA"),
            );
            expect(add).toHaveBeenCalledWith("sticker", "mxc://example.org/dog");
        });
    });

    it("passes a plain unicode choice straight through to onChoose", () => {
        const onChoose = vi.fn();
        render(<HavenEmojiPicker onChoose={onChoose} onFinished={vi.fn()} />);

        capturedProps.onChoose("👍", { unicode: "👍" });

        expect(onChoose).toHaveBeenCalledWith("👍");
    });

    it("translates a chosen custom pack emoji into a CustomEmojiChoice", () => {
        const onChoose = vi.fn();
        render(<HavenEmojiPicker onChoose={onChoose} onFinished={vi.fn()} />);

        const custom = makeCustomEmoji("tada", "mxc://example.org/tada", "Party Pack", "!room:example.org", "packA");
        capturedProps.onChoose(":tada:", custom);

        expect(onChoose).toHaveBeenCalledWith(":tada:", {
            shortcode: "tada",
            mxcUrl: "mxc://example.org/tada",
            packName: "Party Pack",
            roomId: "!room:example.org",
            stateKey: "packA",
            imageInfo: undefined,
        });
    });

    it("sends a freeform reaction from the search filter and records it as recent", async () => {
        const onChoose = vi.fn().mockReturnValue(true);
        const onFinished = vi.fn();
        const addRecent = vi.spyOn(recent, "add").mockImplementation(() => {});
        vi.spyOn(recent, "get").mockReturnValue([]);

        render(<HavenEmojiPicker onChoose={onChoose} onFinished={onFinished} allowFreeformReaction />);
        act(() => capturedProps.onFilterChange("myword"));

        expect(screen.queryByText('React with "myword"')).not.toBeNull();
        await userEvent.click(screen.getByText('React with "myword"'));

        expect(onChoose).toHaveBeenCalledWith("myword");
        expect(addRecent).toHaveBeenCalledWith("myword");
        expect(onFinished).toHaveBeenCalled();
    });

    it("does not offer freeform reaction UI when allowFreeformReaction is unset", () => {
        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} />);
        act(() => capturedProps.onFilterChange("myword"));

        expect(screen.queryByText('React with "myword"')).toBeNull();
    });

    it("routes the sticker empty-state's manage link to open_room_settings with this room, no pending state key", async () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(true);
        const onFinished = vi.fn();

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={onFinished} room={room} mode="sticker" />);
        render(<>{capturedProps.renderEmptyStateCategory({})}</>);

        await userEvent.click(screen.getByText("Create New Pack"));

        expect(onFinished).toHaveBeenCalled();
        expect(dis.dispatch).toHaveBeenCalledWith({
            action: "open_room_settings",
            room_id: room.roomId,
            initial_tab_id: "ROOM_EMOJI_STICKERS_TAB",
        });
        expect(consumePendingManagePackStateKey()).toBeNull();
    });

    it("routes the sticker empty-state's settings link to onOpenSettings when the viewer can't manage packs", async () => {
        const room = mkStubRoom("!room:example.org", "Room", client);
        vi.spyOn(ImagePacks, "getEmoticonPacks").mockReturnValue([]);
        vi.spyOn(ImagePacks, "getRoomImagePacks").mockReturnValue([]);
        vi.spyOn(ImagePacks, "canManageImagePacks").mockReturnValue(false);
        const onFinished = vi.fn();

        render(<HavenEmojiPicker onChoose={vi.fn()} onFinished={onFinished} room={room} mode="sticker" />);
        render(<>{capturedProps.renderEmptyStateCategory({})}</>);

        await userEvent.click(screen.getByText("Favorite Packs"));

        expect(onFinished).toHaveBeenCalled();
        expect(dis.dispatch).toHaveBeenCalledWith({
            action: Action.ViewUserSettings,
            initialTabId: "USER_EMOJI_STICKERS_TAB",
        });
    });
});
