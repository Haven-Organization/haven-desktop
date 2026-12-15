/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { describe, it, expect, vi, afterEach } from "vitest";
import { EventType, RelationType, type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { getEmojiFromUnicode } from "@matrix-org/emojibase-bindings";

import SettingsStore from "../settings/SettingsStore";
import {
    DEFAULT_QUICK_REACTIONS,
    getQuickReactions,
    quickReactionsAsPickerEmoji,
    toggleQuickReaction,
    withSkinTone,
} from "./quickReactions";

vi.mock("../utils/ImagePacks", async (original) => ({
    ...(await original<object>()),
    getFavoritePacks: () => [],
    getEmoticonPacks: () => [],
    getAllJoinedRoomPacks: () => [
        {
            roomId: "!packs:example.org",
            stateKey: "",
            content: { pack: { display_name: "Pack" }, images: { based: { url: "mxc://example.org/based" } } },
        },
    ],
}));

function withSettings(values: Record<string, unknown>): void {
    vi.spyOn(SettingsStore, "getValue").mockImplementation(((name: string) => values[name]) as any);
}

const client = { getRoom: () => null, getSafeUserId: () => "@me:example.org" } as unknown as MatrixClient;

describe("quick reactions", () => {
    afterEach(() => vi.restoreAllMocks());

    it("are the stock eight by default", () => {
        withSettings({ "Haven.quickReactions": { mode: "default", custom: [] } });
        expect(getQuickReactions(client).map((s) => s.key)).toEqual(DEFAULT_QUICK_REACTIONS);
    });

    it("take custom slots (emoji, freeform text and custom emoji), defaults for empty ones", () => {
        withSettings({
            "Haven.quickReactions": {
                mode: "custom",
                custom: [{ key: "🍆" }, null, { key: "yikes" }, { key: "mxc://example.org/based", shortcode: "based" }],
            },
        });
        expect(getQuickReactions(client).slice(0, 5)).toEqual([
            { key: "🍆" },
            { key: "👎" },
            { key: "yikes" },
            { key: "mxc://example.org/based", shortcode: "based" },
            { key: "😕" },
        ]);
    });

    it("are the most used emoji and custom emoji when Frequently Used, filled with defaults", () => {
        withSettings({
            "Haven.quickReactions": { mode: "frequent", custom: [] },
            "recent_emoji": [
                { emoji: "😂", total: 3 },
                { emoji: "cope", total: 9 },
            ],
            "Haven.recentPackImages": { emoticon: [{ mxc: "mxc://example.org/based", total: 5 }], sticker: [] },
        });
        expect(getQuickReactions(client).slice(0, 4)).toEqual([
            { key: "cope" },
            { key: "mxc://example.org/based", shortcode: "based" },
            { key: "😂" },
            { key: "👍" },
        ]);
    });

    it("are the latest picks when Recently Used", () => {
        withSettings({
            "Haven.quickReactions": { mode: "recent", custom: [] },
            "Haven.recentReactionKeys": ["mxc://example.org/based", "👀"],
            "recent_emoji": [{ emoji: "😂", total: 3 }],
        });
        expect(
            getQuickReactions(client)
                .slice(0, 3)
                .map((s) => s.key),
        ).toEqual(["mxc://example.org/based", "👀", "😂"]);
    });

    it("list a skin-toned emoji once, as its base emoji, which the picker shows as an emoji", () => {
        withSettings({
            "Haven.quickReactions": { mode: "recent", custom: [] },
            "Haven.recentReactionKeys": ["👍🏻", "👍", "yikes"],
        });
        const slots = getQuickReactions(client);
        expect(slots.slice(0, 3).map((s) => s.key)).toEqual(["👍", "yikes", ...DEFAULT_QUICK_REACTIONS.slice(1, 2)]);

        // A custom slot can still hold a toned one: the picker shows it as the emoji, not as text.
        const [thumbs] = quickReactionsAsPickerEmoji([{ key: "👍🏻" }], client, undefined);
        expect((thumbs as { isFreeform?: boolean }).isFreeform).toBeUndefined();
        expect(thumbs.hexcode).toBe(getEmojiFromUnicode("👍")!.hexcode);
    });

    it("send a custom emoji reaction with its shortcode, and take a reaction back", () => {
        withSettings({});
        vi.spyOn(SettingsStore, "setValue").mockResolvedValue(undefined);
        const sendEvent = vi.fn();
        const redactEvent = vi.fn();
        const cli = { ...client, sendEvent, redactEvent } as unknown as MatrixClient;
        const event = { getRoomId: () => "!room:example.org", getId: () => "$post", isRedacted: () => false };

        toggleQuickReaction(
            cli,
            event as unknown as MatrixEvent,
            { key: "mxc://example.org/based", shortcode: "based" },
            null,
            true,
        );
        expect(sendEvent).toHaveBeenCalledWith(
            "!room:example.org",
            EventType.Reaction,
            expect.objectContaining({
                "m.relates_to": {
                    rel_type: RelationType.Annotation,
                    event_id: "$post",
                    key: "mxc://example.org/based",
                },
                "com.beeper.reaction.shortcode": ":based:",
            }),
        );

        const mine = { getRelation: () => ({ key: "👍" }), getId: () => "$mine", isRedacted: () => false };
        const reactions = { getAnnotationsBySender: () => ({ "@me:example.org": new Set([mine]) }) };
        toggleQuickReaction(cli, event as unknown as MatrixEvent, { key: "👍" }, reactions as any, true);
        expect(redactEvent).toHaveBeenCalledWith("!room:example.org", "$mine");
    });
});

describe("withSkinTone", () => {
    it("puts a unicode emoji in the user's skin tone, leaving others alone", () => {
        expect(withSkinTone({ key: "👍" }, "light").key).toBe("👍🏻");
        expect(withSkinTone({ key: "👍" }, "none").key).toBe("👍");
        expect(withSkinTone({ key: "😄" }, "light").key).toBe("😄");
        expect(withSkinTone({ key: "mxc://example.org/abc", shortcode: "blob" }, "light").key).toBe(
            "mxc://example.org/abc",
        );
        expect(withSkinTone({ key: "lol" }, "dark").key).toBe("lol");
    });
});
