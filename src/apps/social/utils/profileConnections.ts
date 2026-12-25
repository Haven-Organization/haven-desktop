/*
 * Social Overlay - profileConnections
 *
 * MSC4607 profile connections (MSC4462's `m.connections` with icons and display text), read as the
 * same external handle MSC4503 gave (see liveUserProfile.ts): the first connection that is an
 * account on another network, one with a platform and a handle.
 *
 * A connection is set by whoever owns the profile, so on its own it only shows as a badge or an
 * icon. A handle only takes the MXID's place on a post when the bridge vouched for it, with
 * software.haven.verified_connection state in the user's profile room (see vouchOf), sent by a bot
 * the user's homeserver names as that platform's bridge bot in its client well-known (see bridgeBotsOf).
 */

import { useEffect, useState } from "react";
import { EventTimeline, type MatrixClient } from "matrix-js-sdk/src/matrix";

import { type ExternalHandle } from "./liveUserProfile";

export const CONNECTIONS_STABLE_KEY = "m.connections";
export const CONNECTIONS_UNSTABLE_KEY = "fyi.cisnt.connections";

/**
 * Room state the bridge bot sends in a bridged user's profile room: state key the platform, content
 * the connection itself with the user's ID beside it as user_id.
 */
export const VERIFIED_CONNECTION_EVENT = "software.haven.verified_connection";
const BRIDGE_EVENTS = ["m.bridge", "uk.half-shot.bridge"];

/** MSC4607 caps a connection's value at 200 characters. */
const MAX_VALUE_LENGTH = 200;

/**
 * Haven's own logos for the platforms it knows, shown in place of a connection's icon: MSC4607 asks
 * clients to prefer their own, so a connection can't pass off a lookalike logo.
 */
const BUILT_IN_ICONS: Record<string, string> = {
    activitypub: "app-icons/fediverse.png",
    atproto: "app-icons/bluesky.png",
    nostr: "app-icons/nostr.png",
};

/** One of MSC4607's fields in a connection: the stable name, or the unstable one. */
function field(entry: Record<string, unknown>, name: string): unknown {
    return entry[name] ?? entry[`org.matrix.msc4607.${name}`];
}

function nonEmptyString(value: unknown): string | undefined {
    return typeof value === "string" && value ? value : undefined;
}

/** A link to open: only http(s), as that's all the link dialog opens. */
function httpUri(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    try {
        const { protocol } = new URL(value);
        return protocol === "https:" || protocol === "http:" ? value : undefined;
    } catch {
        return undefined;
    }
}

/** The connection entries in a profile's connections field. */
function connectionEntries(value: unknown): Record<string, unknown>[] {
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object");
}

/** A connection as an external handle, if it's an account on another network. */
function handleOfConnection(entry: Record<string, unknown>): ExternalHandle | undefined {
    const platform = nonEmptyString(field(entry, "platform"));
    const value = nonEmptyString(field(entry, "value"));
    if (!platform || !value || value.length > MAX_VALUE_LENGTH) return undefined;
    const icon = nonEmptyString(field(entry, "icon"));
    return {
        handle: value,
        protocol: {
            id: platform,
            displayname: nonEmptyString(entry.description),
            avatar_url: icon?.startsWith("mxc://") ? icon : undefined,
            builtInIcon: BUILT_IN_ICONS[platform],
        },
        url: httpUri(entry.uri),
        source: "msc4607",
    };
}

/** The first account on another network in a profile's MSC4607 connections. */
export function extractConnectionHandle(info: Record<string, unknown>): ExternalHandle | undefined {
    const entries = connectionEntries(info[CONNECTIONS_STABLE_KEY] ?? info[CONNECTIONS_UNSTABLE_KEY]);
    for (const entry of entries) {
        const handle = handleOfConnection(entry);
        if (handle) return handle;
    }
    return undefined;
}

function serverOf(userId: string): string {
    return userId.slice(userId.indexOf(":") + 1);
}

/** A vouched-for handle and the bot that vouched for it, by the room's word alone. */
export interface Vouch {
    handle: string;
    platform: string;
    bot: string;
}

/**
 * `userId`'s handle, when it's from MSC4607 and their profile room (loaded here) vouches for it:
 * software.haven.verified_connection state for them (state key the platform, content the same
 * connection with user_id the user), sent by the bot that the room's m.bridge state names as that
 * platform's bridge bot, on the user's own server and not the user.
 *
 * Room state can name any account as a bridge bot, and a local user is admin of their own profile
 * room, so this isn't enough on its own: the bot must also be one their homeserver names (see
 * useVerifiedHandle).
 */
export function vouchOf(
    client: MatrixClient,
    userId: string,
    profile: { externalHandle?: ExternalHandle; profileRoom?: { roomId: string } } | null | undefined,
): Vouch | undefined {
    const handle = profile?.externalHandle;
    if (handle?.source !== "msc4607" || !profile?.profileRoom) return undefined;
    const state = client.getRoom(profile.profileRoom.roomId)?.getLiveTimeline().getState(EventTimeline.FORWARDS);
    const event = state?.getStateEvents(VERIFIED_CONNECTION_EVENT, handle.protocol.id);
    const sender = event?.getSender();
    if (!state || !event || event.getContent().user_id !== userId) return undefined;
    if (!sender || sender === userId || serverOf(sender) !== serverOf(userId)) return undefined;

    const isPlatformBot = BRIDGE_EVENTS.flatMap((type) => state.getStateEvents(type)).some((bridge) => {
        const content = bridge.getContent();
        return content.bridgebot === sender && content.protocol?.id === handle.protocol.id;
    });
    if (!isPlatformBot) return undefined;

    const vouched = handleOfConnection(event.getContent());
    const same =
        vouched?.handle === handle.handle && vouched.protocol.id === handle.protocol.id && vouched.url === handle.url;
    return same ? { handle: handle.handle, platform: handle.protocol.id, bot: sender } : undefined;
}

/** Where a homeserver names its bridge bots, in its client well-known: `{ [platform]: mxid }`. */
export const WELL_KNOWN_BRIDGE_BOTS_KEY = "software.haven.bridge_bots";
/** How long a failed or empty answer is kept before asking again. */
const RETRY_AFTER_MS = 10 * 60 * 1000;

const botCache = new Map<string, { bots: Promise<Set<string>>; until: number }>();

async function fetchJson(url: string): Promise<Record<string, unknown> | undefined> {
    try {
        const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
        if (!res.ok) return undefined;
        const json = await res.json();
        return json && typeof json === "object" ? json : undefined;
    } catch {
        return undefined;
    }
}

async function fetchBridgeBots(server: string, platform: string): Promise<Set<string>> {
    const host = server.replace(/:\d+$/, "");
    const wellKnown = await fetchJson(`https://${host}/.well-known/matrix/client`);
    const bots = wellKnown?.[WELL_KNOWN_BRIDGE_BOTS_KEY] as Record<string, unknown> | undefined;
    const bot = bots && typeof bots === "object" ? bots[platform] : undefined;
    // Only an account on that homeserver: it can't speak for anyone else's.
    return typeof bot === "string" && bot.startsWith("@") && serverOf(bot) === server ? new Set([bot]) : new Set();
}

/**
 * The bridge bots `server` names for `platform`, in its client well-known under
 * software.haven.bridge_bots. Only the server's admin can change that, so a user can't name a bot
 * of their own. Kept for the session once found, and asked again after a while when not.
 */
export function bridgeBotsOf(server: string, platform: string): Promise<Set<string>> {
    const key = `${server} ${platform}`;
    const cached = botCache.get(key);
    if (cached && Date.now() < cached.until) return cached.bots;
    const bots = fetchBridgeBots(server, platform);
    const entry = { bots, until: Infinity };
    botCache.set(key, entry);
    void bots.then((found) => {
        if (!found.size) entry.until = Date.now() + RETRY_AFTER_MS;
    });
    return bots;
}

/** For tests: forgets the bridge bots found so far. */
export function clearBridgeBotCache(): void {
    botCache.clear();
}

/**
 * `userId`'s handle, when the bridge vouched for it in their profile room (vouchOf) and their
 * homeserver names the vouching bot as that platform's bridge bot (bridgeBotsOf).
 */
export function useVerifiedHandle(
    client: MatrixClient,
    userId: string | undefined,
    profile: { externalHandle?: ExternalHandle; profileRoom?: { roomId: string } } | null | undefined,
): string | undefined {
    const vouch = userId ? vouchOf(client, userId, profile) : undefined;
    const [trusted, setTrusted] = useState<{ bot: string; platform: string } | undefined>();
    const bot = vouch?.bot;
    const platform = vouch?.platform;

    useEffect(() => {
        if (!bot || !platform) return;
        let cancelled = false;
        void bridgeBotsOf(serverOf(bot), platform).then((bots) => {
            if (!cancelled) setTrusted(bots.has(bot) ? { bot, platform } : undefined);
        });
        return () => {
            cancelled = true;
        };
    }, [bot, platform]);

    return vouch && trusted?.bot === vouch.bot && trusted.platform === vouch.platform ? vouch.handle : undefined;
}
