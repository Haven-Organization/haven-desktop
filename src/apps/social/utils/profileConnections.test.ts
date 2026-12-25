/*
 * Social Overlay - profileConnections tests
 */

import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { type MatrixClient, MatrixEvent } from "matrix-js-sdk/src/matrix";

import {
    bridgeBotsOf,
    clearBridgeBotCache,
    CONNECTIONS_STABLE_KEY,
    CONNECTIONS_UNSTABLE_KEY,
    extractConnectionHandle,
    VERIFIED_CONNECTION_EVENT,
    vouchOf,
} from "./profileConnections";

const GHOST = "@fedi_alice_mastodon.social:bridge.example";
const BOT = "@bridgebot:bridge.example";
const ROOM = "!profile:bridge.example";
const ALICE_VOUCH = { handle: "@alice@mastodon.social", platform: "activitypub", bot: BOT };

const fediverse = {
    "description": "Fediverse",
    "uri": "https://mastodon.social/@alice",
    "org.matrix.msc4607.platform": "activitypub",
    "org.matrix.msc4607.icon": "mxc://bridge.example/logo",
    "org.matrix.msc4607.value": "@alice@mastodon.social",
};

describe("extractConnectionHandle", () => {
    it("reads the first account on another network from the unstable field", () => {
        const info = {
            [CONNECTIONS_UNSTABLE_KEY]: [{ description: "Website", uri: "https://example.org" }, fediverse],
        };
        expect(extractConnectionHandle(info)).toEqual({
            handle: "@alice@mastodon.social",
            protocol: {
                id: "activitypub",
                displayname: "Fediverse",
                avatar_url: "mxc://bridge.example/logo",
                builtInIcon: "app-icons/fediverse.png",
            },
            url: "https://mastodon.social/@alice",
            source: "msc4607",
        });
    });

    it("reads stable field names, and has no built-in icon for an unknown platform", () => {
        const info = {
            [CONNECTIONS_STABLE_KEY]: [
                { platform: "xmpp", value: "alice@example.org", icon: "https://evil.example/x" },
            ],
        };
        const handle = extractConnectionHandle(info);
        expect(handle?.handle).toBe("alice@example.org");
        expect(handle?.protocol.builtInIcon).toBeUndefined();
        // Only an mxc:// icon is used.
        expect(handle?.protocol.avatar_url).toBeUndefined();
        expect(handle?.url).toBeUndefined();
    });

    it("skips entries without a platform or value, or with a value too long, and links that aren't http(s)", () => {
        expect(
            extractConnectionHandle({ [CONNECTIONS_UNSTABLE_KEY]: [{ uri: "https://example.org" }] }),
        ).toBeUndefined();
        expect(
            extractConnectionHandle({
                [CONNECTIONS_UNSTABLE_KEY]: [{ ...fediverse, "org.matrix.msc4607.value": "a".repeat(201) }],
            }),
        ).toBeUndefined();
        const handle = extractConnectionHandle({
            [CONNECTIONS_UNSTABLE_KEY]: [{ ...fediverse, uri: "javascript:alert(1)" }],
        });
        expect(handle?.url).toBeUndefined();
        expect(extractConnectionHandle({ [CONNECTIONS_UNSTABLE_KEY]: "nope" })).toBeUndefined();
    });
});

describe("vouchOf", () => {
    function stateEvent(type: string, stateKey: string, sender: string, content: object): MatrixEvent {
        return new MatrixEvent({ type, state_key: stateKey, sender, content, room_id: ROOM, event_id: `$${type}` });
    }

    function clientWith(events: MatrixEvent[]): MatrixClient {
        const state = {
            getStateEvents: (type: string, stateKey?: string) => {
                const matching = events.filter((event) => event.getType() === type);
                return stateKey === undefined
                    ? matching
                    : (matching.find((event) => event.getStateKey() === stateKey) ?? null);
            },
        };
        const room = { getLiveTimeline: () => ({ getState: () => state }) };
        return { getRoom: (roomId: string) => (roomId === ROOM ? room : null) } as unknown as MatrixClient;
    }

    const bridgeOf = (bot: string, platform = "activitypub", type = "m.bridge"): MatrixEvent =>
        stateEvent(type, `${platform}://${bot}`, bot, { bridgebot: bot, protocol: { id: platform } });
    const bridge = bridgeOf(BOT);
    const vouched = (
        sender = BOT,
        connection: object = fediverse,
        userId = GHOST,
        platform = "activitypub",
    ): MatrixEvent => stateEvent(VERIFIED_CONNECTION_EVENT, platform, sender, { user_id: userId, ...connection });
    const profile = {
        externalHandle: extractConnectionHandle({ [CONNECTIONS_UNSTABLE_KEY]: [fediverse] }),
        profileRoom: { roomId: ROOM },
    };

    it("gives the handle the room's bridge bot vouched for", () => {
        expect(vouchOf(clientWith([bridge, vouched()]), GHOST, profile)).toEqual(ALICE_VOUCH);
    });

    it("accepts a bridge bot named by the legacy bridge event", () => {
        const legacy = bridgeOf(BOT, "activitypub", "uk.half-shot.bridge");
        expect(vouchOf(clientWith([legacy, vouched()]), GHOST, profile)).toEqual(ALICE_VOUCH);
    });

    it("gives nothing without the bridge's word for it", () => {
        // No verified connections, or the profile room isn't loaded.
        expect(vouchOf(clientWith([bridge]), GHOST, profile)).toBeUndefined();
        expect(vouchOf(clientWith([]), GHOST, { ...profile, profileRoom: { roomId: "!other:x" } })).toBeUndefined();
        // Sent by someone the room's bridge state doesn't name, or by the user themselves.
        const other = "@someone:bridge.example";
        expect(vouchOf(clientWith([bridge, vouched(other)]), GHOST, profile)).toBeUndefined();
        const selfBridge = bridgeOf(GHOST);
        expect(vouchOf(clientWith([selfBridge, vouched(GHOST)]), GHOST, profile)).toBeUndefined();
        // A bot on another server.
        const farBot = "@bridgebot:elsewhere.example";
        const farBridge = bridgeOf(farBot);
        expect(vouchOf(clientWith([farBridge, vouched(farBot)]), GHOST, profile)).toBeUndefined();
    });

    it("gives nothing from another platform's bridge bot, or about someone else", () => {
        const nostrBot = "@nostrbot:bridge.example";
        const nostrBridge = bridgeOf(nostrBot, "nostr");
        expect(vouchOf(clientWith([nostrBridge, vouched(nostrBot)]), GHOST, profile)).toBeUndefined();
        // Filed under the wrong platform.
        expect(vouchOf(clientWith([bridge, vouched(BOT, fediverse, GHOST, "nostr")]), GHOST, profile)).toBeUndefined();
        const otherGhost = "@fedi_bob_mastodon.social:bridge.example";
        expect(vouchOf(clientWith([bridge, vouched(BOT, fediverse, otherGhost)]), GHOST, profile)).toBeUndefined();
    });

    it("gives nothing when the bridge vouched for a different account", () => {
        const differentLink = { ...fediverse, uri: "https://phish.example/@alice" };
        expect(vouchOf(clientWith([bridge, vouched(BOT, differentLink)]), GHOST, profile)).toBeUndefined();
    });

    it("treats a cleared event as absent", () => {
        const cleared = stateEvent(VERIFIED_CONNECTION_EVENT, "activitypub", BOT, {});
        expect(vouchOf(clientWith([bridge, cleared]), GHOST, profile)).toBeUndefined();
    });

    it("gives nothing for an MSC4503 handle", () => {
        const msc4503 = { ...profile, externalHandle: { ...profile.externalHandle!, source: "msc4503" as const } };
        expect(vouchOf(clientWith([bridge, vouched()]), GHOST, msc4503)).toBeUndefined();
    });
});

describe("bridgeBotsOf", () => {
    let wellKnown: Record<string, unknown>;
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        clearBridgeBotCache();
        wellKnown = { "software.haven.bridge_bots": { activitypub: BOT } };
        fetchMock = vi.fn(async (url: string) =>
            url === "https://bridge.example/.well-known/matrix/client"
                ? new Response(JSON.stringify(wellKnown))
                : new Response("", { status: 404 }),
        );
        vi.stubGlobal("fetch", fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it("reads the bot the homeserver's well-known names for the platform", async () => {
        expect(await bridgeBotsOf("bridge.example", "activitypub")).toEqual(new Set([BOT]));
        // Kept once found.
        await bridgeBotsOf("bridge.example", "activitypub");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("finds nothing for a platform the server doesn't name, or a bot on another server", async () => {
        expect(await bridgeBotsOf("bridge.example", "nostr")).toEqual(new Set());
        clearBridgeBotCache();
        wellKnown = { "software.haven.bridge_bots": { activitypub: "@bridgebot:elsewhere.example" } };
        expect(await bridgeBotsOf("bridge.example", "activitypub")).toEqual(new Set());
    });

    it("finds nothing when the server is unreachable, and asks again later", async () => {
        fetchMock.mockRejectedValueOnce(new Error("offline"));
        expect(await bridgeBotsOf("bridge.example", "activitypub")).toEqual(new Set());
        await Promise.resolve();
        vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60 * 1000);
        expect(await bridgeBotsOf("bridge.example", "activitypub")).toEqual(new Set([BOT]));
        vi.restoreAllMocks();
    });
});
