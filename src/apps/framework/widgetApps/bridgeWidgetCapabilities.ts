/*
 * Haven: what the Fediverse, Bluesky and Nostr widgets built into Haven may do without asking, for
 * their Create Profile window: reading rooms to find one already marked as your profile, inviting
 * their bridge's bot to it, and downloading avatars and banners. Changing a room's power levels
 * still asks, as anything else does.
 *
 * Only a widget Haven runs from its host's bundled list is one of these (runningWidget.ts): a room
 * widget, or one the user added to Apps, never is, whatever its id or URL. And its messages are
 * taken only from its own frame, not frames inside it (widgetSource.ts).
 */

import { MatrixCapabilities, WidgetEventCapability, EventDirection, EventKind } from "matrix-widget-api";

/** State a bridge widget may read in any room: what makes a room a profile, how it looks, and its bridges. */
const READABLE_STATE = new Set([
    "org.matrix.msc4501.social.profile_user_id",
    "m.room.create",
    "m.room.name",
    "m.room.avatar",
    "m.room.topic",
    "page.codeberg.everypizza.room.banner",
    "m.room.power_levels",
    "m.room.member",
    // Which networks a room is bridged to, for their icons next to it (as roomBridges.ts reads them).
    "m.bridge",
    "uk.half-shot.bridge",
]);

const ALLOWED = new Set<string>(["org.matrix.msc2762.timeline:*", MatrixCapabilities.MSC4039DownloadFile]);

/**
 * Whether the bridge widget bundled as `bridge` ("fediverse", "bluesky" or "nostr") may have
 * `capability` without asking. Of what it may send, only its own bot's member event, which is how
 * it invites the bot to a room; the bot's user name is the bridge's (e.g. @bluesky:example.org).
 */
export function isBridgeWidgetCapability(capability: string, bridge: string): boolean {
    if (ALLOWED.has(capability)) return true;
    const [event] = WidgetEventCapability.findEventCapabilities([capability]);
    if (!event || event.kind !== EventKind.State) return false;
    if (event.direction === EventDirection.Receive) return READABLE_STATE.has(event.eventType);
    return event.eventType === "m.room.member" && !!event.keyStr && isBotOf(event.keyStr, bridge);
}

function isBotOf(userId: string, bridge: string): boolean {
    return !!bridge && userId.startsWith(`@${bridge}:`) && /^@[^\s:]+:[^\s]+$/.test(userId);
}
