// Haven: what a bridge widget built into Haven may do without asking.
import { describe, expect, it } from "vitest";

import { isBridgeWidgetCapability } from "./bridgeWidgetCapabilities";

const receive = (type: string): string => `org.matrix.msc2762.receive.state_event:${type}`;
const send = (type: string): string => `org.matrix.msc2762.send.state_event:${type}`;

describe("isBridgeWidgetCapability", () => {
    it("allows reading rooms, profile room state, members and bridges, and downloading files", () => {
        for (const cap of [
            "org.matrix.msc2762.timeline:*",
            "org.matrix.msc4039.download_file",
            receive("org.matrix.msc4501.social.profile_user_id"),
            receive("m.room.create"),
            receive("m.room.name"),
            receive("m.room.avatar"),
            receive("m.room.topic"),
            receive("page.codeberg.everypizza.room.banner"),
            receive("m.room.power_levels"),
            receive("m.room.member#@alice:example.org"),
            receive("m.room.member#@nostr:example.org"),
            receive("m.bridge"),
            receive("uk.half-shot.bridge"),
        ]) {
            expect(isBridgeWidgetCapability(cap, "bluesky")).toBe(true);
        }
    });

    it("allows sending only its own bot's member event", () => {
        expect(isBridgeWidgetCapability(send("m.room.member#@bluesky:example.org"), "bluesky")).toBe(true);
        expect(isBridgeWidgetCapability(send("m.room.member#@fediverse:example.org"), "bluesky")).toBe(false);
        expect(isBridgeWidgetCapability(send("m.room.member#@blueskyfan:example.org"), "bluesky")).toBe(false);
        expect(isBridgeWidgetCapability(send("m.room.member#@alice:example.org"), "bluesky")).toBe(false);
        expect(isBridgeWidgetCapability(send("m.room.member"), "bluesky")).toBe(false);
        expect(isBridgeWidgetCapability(send("m.room.member#@bluesky:example.org"), "")).toBe(false);
    });

    it("leaves everything else to the user", () => {
        for (const cap of [
            send("m.room.power_levels"),
            send("m.room.name"),
            send("m.bridge"),
            receive("m.room.encryption"),
            "org.matrix.msc2762.send.event:m.room.message",
            "org.matrix.msc2762.receive.event:m.room.message",
            "org.matrix.msc2762.timeline:!room:example.org",
            "org.matrix.msc2931.navigate",
            "m.always_on_screen",
        ]) {
            expect(isBridgeWidgetCapability(cap, "bluesky")).toBe(false);
        }
    });
});
