/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { type MatrixClient, type MatrixEvent, type Room, type RoomMember } from "matrix-js-sdk/src/matrix";
import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { stubClient, mkStubRoom, mkEvent, tearDownAfterTest } from "test-utils";

import {
    ReactionsRowButtonTooltipViewModel,
    type ReactionsRowButtonTooltipViewModelProps,
} from "./ReactionsRowButtonTooltipViewModel";
import { unicodeToShortcode } from "../../../../../HtmlUtils";
import SettingsStore from "../../../../../settings/SettingsStore";

vi.mock("../../../../../HtmlUtils", async () => ({
    ...(await vi.importActual("../../../../../HtmlUtils")),
    unicodeToShortcode: vi.fn(),
}));

const mockedUnicodeToShortcode = vi.mocked(unicodeToShortcode);

describe("ReactionsRowButtonTooltipViewModel", () => {
    let client: MatrixClient;
    let room: Room;
    let mxEvent: MatrixEvent;

    const createReactionEvent = (senderId: string, content?: Record<string, unknown>): MatrixEvent => {
        return mkEvent({
            event: true,
            type: "m.reaction",
            room: room.roomId,
            user: senderId,
            content: {
                "m.relates_to": { rel_type: "m.annotation", event_id: mxEvent.getId(), key: "👍" },
                ...content,
            },
        });
    };

    const createProps = (
        overrides?: Partial<ReactionsRowButtonTooltipViewModelProps>,
    ): ReactionsRowButtonTooltipViewModelProps => ({
        client,
        mxEvent,
        content: "👍",
        reactionEvents: [],
        customReactionImagesEnabled: false,
        ...overrides,
    });

    beforeEach(() => {
        client = stubClient();
        room = mkStubRoom("!room:example.org", "Test Room", client);
        vi.spyOn(client, "getRoom").mockReturnValue(room);

        mxEvent = mkEvent({
            event: true,
            type: "m.room.message",
            room: room.roomId,
            user: "@sender:example.org",
            content: { body: "Test message", msgtype: "m.text" },
        });

        mockedUnicodeToShortcode.mockImplementation((char: string) => {
            if (char === "👍") return ":thumbsup:";
            return "";
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        mockedUnicodeToShortcode.mockReset();
    });

    it("should return undefined snapshot when room is not found", () => {
        vi.spyOn(client, "getRoom").mockReturnValue(null);

        const vm = tearDownAfterTest(new ReactionsRowButtonTooltipViewModel(createProps()));
        const snapshot = vm.getSnapshot();

        expect(snapshot.formattedSenders).toBeUndefined();
        expect(snapshot.caption).toBeUndefined();
    });

    it("should return undefined snapshot when MatrixClient is unavailable", () => {
        const vm = tearDownAfterTest(new ReactionsRowButtonTooltipViewModel(createProps({ client: null })));
        const snapshot = vm.getSnapshot();

        expect(snapshot.formattedSenders).toBeUndefined();
        expect(snapshot.caption).toBeUndefined();
    });

    it("should compute formattedSenders and caption from reaction events", () => {
        const reactionEvent = createReactionEvent("@alice:example.org");
        vi.spyOn(room, "getMember").mockReturnValue({ name: "Alice", userId: "@alice:example.org" } as RoomMember);

        const vm = new ReactionsRowButtonTooltipViewModel(createProps({ reactionEvents: [reactionEvent] }));
        tearDownAfterTest(vm);
        const snapshot = vm.getSnapshot();

        expect(snapshot.formattedSenders).toBe("Alice");
        expect(snapshot.caption).toContain(":thumbsup:");
    });

    // Haven: formatted names (MSC4589) in the list of who reacted, with the "Formatted names" lab on.
    it("shows senders' formatted names, but not over a name disambiguated with the user's ID", () => {
        vi.spyOn(SettingsStore, "getValue").mockImplementation(
            (name) => name === "feature_msc4589_formatted_displaynames",
        );
        const member = (userId: string, name: string, rawDisplayName: string): RoomMember =>
            ({
                userId,
                name,
                rawDisplayName,
                membership: "join",
                events: {
                    member: {
                        getContent: () => ({
                            "displayname": rawDisplayName,
                            "org.matrix.msc4589.formatted_displayname": {
                                format: "org.matrix.custom.html",
                                formatted_body: `<b>${rawDisplayName}</b>`,
                            },
                        }),
                    },
                },
            }) as unknown as RoomMember;
        vi.spyOn(room, "getMember").mockImplementation((userId) =>
            userId === "@alice:example.org"
                ? member(userId, "Alice", "Alice")
                : member(userId!, "Bob (@bob:example.org)", "Bob"),
        );

        const vm = new ReactionsRowButtonTooltipViewModel(
            createProps({
                reactionEvents: [createReactionEvent("@alice:example.org"), createReactionEvent("@bob:example.org")],
            }),
        );
        tearDownAfterTest(vm);
        const snapshot = vm.getSnapshot();

        expect(snapshot.formattedSenders).toBe("Alice and Bob (@bob:example.org)");
        expect(snapshot.formattedSendersKey).toContain("<b>Alice</b>");
        expect(snapshot.formattedSendersKey).not.toContain("<b>Bob</b>");
        expect(snapshot.formattedSendersNode).toBeTruthy();
    });

    it("should fall back to sender ID when member is not found", () => {
        const reactionEvent = createReactionEvent("@unknown:example.org");
        vi.spyOn(room, "getMember").mockReturnValue(null);

        const vm = new ReactionsRowButtonTooltipViewModel(createProps({ reactionEvents: [reactionEvent] }));
        tearDownAfterTest(vm);

        expect(vm.getSnapshot().formattedSenders).toBe("@unknown:example.org");
    });

    it("should use custom reaction shortcode when customReactionImagesEnabled is true", () => {
        mockedUnicodeToShortcode.mockReturnValue("");
        const reactionEvent = createReactionEvent("@alice:example.org", {
            "com.beeper.reaction.shortcode": "custom_emoji",
        });
        vi.spyOn(room, "getMember").mockReturnValue({ name: "Alice", userId: "@alice:example.org" } as RoomMember);

        const vm = new ReactionsRowButtonTooltipViewModel(
            createProps({
                content: "mxc://custom/emoji",
                reactionEvents: [reactionEvent],
                customReactionImagesEnabled: true,
            }),
        );
        tearDownAfterTest(vm);

        expect(vm.getSnapshot().caption).toContain("custom_emoji");
    });

    it("should not use custom reaction shortcode when customReactionImagesEnabled is false", () => {
        mockedUnicodeToShortcode.mockReturnValue("");
        const reactionEvent = createReactionEvent("@alice:example.org", {
            "com.beeper.reaction.shortcode": "custom_emoji",
        });
        vi.spyOn(room, "getMember").mockReturnValue({ name: "Alice", userId: "@alice:example.org" } as RoomMember);

        const vm = new ReactionsRowButtonTooltipViewModel(
            createProps({
                content: "mxc://custom/emoji",
                reactionEvents: [reactionEvent],
                customReactionImagesEnabled: false,
            }),
        );
        tearDownAfterTest(vm);

        expect(vm.getSnapshot().caption).toBeUndefined();
    });

    // Haven: regression test for a real bug - the loop computing customReactionName used to
    // reassign it unconditionally on every reactor event, so a later reactor whose own event
    // lacked the shortcode metadata silently clobbered one an earlier reactor's event already had,
    // dropping the "reacted with :name:" caption entirely. The fix keeps the first shortcode found
    // (customReactionName ||= ...) - this pins that down.
    it("keeps the first reactor's shortcode when a later reactor's event lacks it", () => {
        mockedUnicodeToShortcode.mockReturnValue("");
        const firstReaction = createReactionEvent("@alice:example.org", {
            "com.beeper.reaction.shortcode": "custom_emoji",
        });
        const laterReaction = createReactionEvent("@bob:example.org"); // no shortcode metadata
        vi.spyOn(room, "getMember").mockImplementation((userId) => {
            const names: Record<string, string> = { "@alice:example.org": "Alice", "@bob:example.org": "Bob" };
            return names[userId!] ? ({ name: names[userId!], userId } as RoomMember) : null;
        });

        const vm = new ReactionsRowButtonTooltipViewModel(
            createProps({
                content: "mxc://custom/emoji",
                reactionEvents: [firstReaction, laterReaction],
                customReactionImagesEnabled: true,
            }),
        );

        expect(vm.getSnapshot().caption).toContain("custom_emoji");
    });

    // Haven: freeform-text reactions (e.g. "LOST", not a real emoji and not a custom pack image)
    // used to render their raw text through the same giant-icon slot as a real emoji, and got no
    // "reacted with ..." caption at all since there's no shortcode for arbitrary text. Fixed to
    // suppress the icon (hasEmojiIcon: false) and fall back to the raw content as the caption.
    it("treats a freeform-text reaction as caption-only, with no icon", () => {
        mockedUnicodeToShortcode.mockReturnValue("");
        const reactionEvent = createReactionEvent("@alice:example.org");
        vi.spyOn(room, "getMember").mockReturnValue({ name: "Alice", userId: "@alice:example.org" } as RoomMember);

        const vm = new ReactionsRowButtonTooltipViewModel(
            createProps({ content: "LOST", reactionEvents: [reactionEvent] }),
        );
        const snapshot = vm.getSnapshot();

        expect(snapshot.hasEmojiIcon).toBe(false);
        expect(snapshot.caption).toBe("reacted with LOST");
    });

    it("still shows an icon and shortcode caption for a real emoji reaction", () => {
        const reactionEvent = createReactionEvent("@alice:example.org");
        vi.spyOn(room, "getMember").mockReturnValue({ name: "Alice", userId: "@alice:example.org" } as RoomMember);

        const vm = new ReactionsRowButtonTooltipViewModel(
            createProps({ content: "👍", reactionEvents: [reactionEvent] }),
        );
        const snapshot = vm.getSnapshot();

        expect(snapshot.hasEmojiIcon).toBe(true);
        expect(snapshot.caption).toContain(":thumbsup:");
    });

    it("shows an icon for a custom pack image reaction but no caption when it has no shortcode", () => {
        mockedUnicodeToShortcode.mockReturnValue("");
        const reactionEvent = createReactionEvent("@alice:example.org");
        vi.spyOn(room, "getMember").mockReturnValue({ name: "Alice", userId: "@alice:example.org" } as RoomMember);

        const vm = new ReactionsRowButtonTooltipViewModel(
            createProps({
                content: "mxc://custom/emoji",
                reactionEvents: [reactionEvent],
                customReactionImagesEnabled: true,
            }),
        );
        const snapshot = vm.getSnapshot();

        expect(snapshot.hasEmojiIcon).toBe(true);
        expect(snapshot.caption).toBeUndefined();
    });

    it("passes content and onOpenDialog straight through to the snapshot", () => {
        const onOpenDialog = vi.fn();
        const reactionEvent = createReactionEvent("@alice:example.org");
        vi.spyOn(room, "getMember").mockReturnValue({ name: "Alice", userId: "@alice:example.org" } as RoomMember);

        const vm = new ReactionsRowButtonTooltipViewModel(
            createProps({ reactionEvents: [reactionEvent], onOpenDialog }),
        );
        const snapshot = vm.getSnapshot();

        expect(snapshot.content).toBe("👍");
        expect(snapshot.onOpenDialog).toBe(onOpenDialog);
    });

    it("should update snapshot and notify subscribers when setProps is called", () => {
        const aliceReaction = createReactionEvent("@alice:example.org");
        const bobReaction = createReactionEvent("@bob:example.org");

        vi.spyOn(room, "getMember").mockImplementation((userId) => {
            const names: Record<string, string> = { "@alice:example.org": "Alice", "@bob:example.org": "Bob" };
            return names[userId!] ? ({ name: names[userId!], userId } as RoomMember) : null;
        });

        const vm = new ReactionsRowButtonTooltipViewModel(createProps({ reactionEvents: [aliceReaction] }));
        tearDownAfterTest(vm);
        expect(vm.getSnapshot().formattedSenders).toBe("Alice");

        const subscriber = vi.fn();
        vm.subscribe(subscriber);

        vm.setProps({ reactionEvents: [aliceReaction, bobReaction] });

        expect(subscriber).toHaveBeenCalled();
        expect(vm.getSnapshot().formattedSenders).toContain("Alice");
        expect(vm.getSnapshot().formattedSenders).toContain("Bob");
    });
});
