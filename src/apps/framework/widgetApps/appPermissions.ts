/*
 * Haven apps framework - the choices the user told a widget app to remember on this device: what it
 * may do, whether it loads without asking, whether it may confirm who they are, and on desktop its
 * camera and microphone. Shown on the app's page in Settings > Apps, where each can be forgotten so
 * the app asks again.
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { type Capability, WidgetKind } from "matrix-widget-api";

import { ElementWidget } from "../../../../element-web/apps/web/src/stores/widgets/WidgetMessaging";
import {
    forgetRememberedCapabilitiesForWidget,
    getRememberedCapabilitiesForWidget,
} from "../../../../element-web/apps/web/src/stores/widgets/ElementWidgetDriver";
import { OIDCState } from "../../../../element-web/apps/web/src/stores/widgets/WidgetPermissionStore";
import { SDKContextClass } from "../../../../element-web/apps/web/src/contexts/SDKContextClass";
import PlatformPeg from "../../../../element-web/apps/web/src/PlatformPeg";
import { type WidgetMediaPermission } from "../../../../element-web/apps/web/src/widgets/WidgetMediaPermissions";
import { widgetToRun } from "./runningWidget";
import { type WidgetAppEntry, widgetAppRoomId } from "./widgetApps";
import { originOf } from "./widgetTemplate";

/** What is remembered for the app in one place it runs: a room, or no room. */
export interface RememberedInPlace {
    /** The room, or null for the app run without one. */
    roomId: string | null;
    kind: WidgetKind;
    /** The capabilities the user allowed. */
    capabilities: Capability[];
    /** Whether it loads without asking. */
    loadsWithoutAsking: boolean;
    /** Whether it may confirm who the user is to its site, if they answered. */
    identity: "allowed" | "refused" | undefined;
}

/** The camera and microphone answers for the app's site, on desktop. */
export type RememberedMedia = Partial<Record<WidgetMediaPermission, boolean>>;

const CAPS_PREFIX = "haven_app_caps|";
const LOAD_PREFIX = "mx_widget_load_";
const OPENID_PREFIX = "mx_widget_openid_";

function localStorageKeys(): string[] {
    const keys: string[] = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key) keys.push(key);
        }
    } catch {
        // Nothing can be remembered without it.
    }
    return keys;
}

/**
 * The rooms anything could be remembered in for this app. Approvals are kept per room, so this looks
 * for any room named in them, along with the room the app is set to now; each is then checked exactly.
 */
function candidateRooms(client: MatrixClient, entry: WidgetAppEntry): Set<string> {
    const rooms = new Set<string>();
    const current = widgetAppRoomId(client, entry);
    if (current) rooms.add(current);
    const capsForRooms = `${CAPS_PREFIX}haven_${entry.id}_`;
    for (const key of localStorageKeys()) {
        if (key.startsWith(capsForRooms)) {
            const roomId = key.slice(capsForRooms.length).split("|")[0];
            if (roomId.startsWith("!")) rooms.add(roomId);
            continue;
        }
        const prefix = key.startsWith(LOAD_PREFIX) ? LOAD_PREFIX : key.startsWith(OPENID_PREFIX) ? OPENID_PREFIX : null;
        if (!prefix) continue;
        let decoded: string;
        try {
            decoded = decodeURIComponent(key.slice(prefix.length));
        } catch {
            continue;
        }
        const location = decoded.split("::")[0];
        if (location.startsWith("!")) rooms.add(location);
    }
    return rooms;
}

/** The widget the app runs as in a place, as its page builds it, so its approvals match exactly. */
function widgetIn(client: MatrixClient, entry: WidgetAppEntry, roomId: string | null): ElementWidget {
    return new ElementWidget(widgetToRun(entry, roomId, client.getSafeUserId()));
}

function kindFor(roomId: string | null): WidgetKind {
    return roomId ? WidgetKind.Room : WidgetKind.Account;
}

/** Everything remembered for the app on this device, one entry per place with anything in it. */
export function rememberedForApp(client: MatrixClient, entry: WidgetAppEntry): RememberedInPlace[] {
    const store = SDKContextClass.instance.widgetPermissionStore;
    const places = [null, ...[...candidateRooms(client, entry)].sort()];
    const remembered: RememberedInPlace[] = [];
    for (const roomId of places) {
        const widget = widgetIn(client, entry, roomId);
        const kind = kindFor(roomId);
        const room = roomId ?? undefined;
        const oidc = store.getOIDCState(widget, kind, room);
        const place: RememberedInPlace = {
            roomId,
            kind,
            capabilities: getRememberedCapabilitiesForWidget(widget, true),
            // A bundled app always loads without asking, so there's nothing remembered to show.
            loadsWithoutAsking: !entry.bundled && store.isLoadPermissionRemembered(widget, kind, room),
            identity: oidc === OIDCState.Allowed ? "allowed" : oidc === OIDCState.Denied ? "refused" : undefined,
        };
        if (place.capabilities.length || place.loadsWithoutAsking || place.identity) remembered.push(place);
    }
    return remembered;
}

/** What in a place to forget. */
export type RememberedChoice = "capabilities" | "load" | "identity";

/** Forgets a choice, so the app asks again the next time it opens there. */
export function forgetForApp(
    client: MatrixClient,
    entry: WidgetAppEntry,
    roomId: string | null,
    choice: RememberedChoice,
): void {
    const store = SDKContextClass.instance.widgetPermissionStore;
    const widget = widgetIn(client, entry, roomId);
    const kind = kindFor(roomId);
    const room = roomId ?? undefined;
    if (choice === "capabilities") forgetRememberedCapabilitiesForWidget(widget, true);
    else if (choice === "load") store.revokeLoadPermission(widget, kind, room);
    else store.setOIDCState(widget, kind, room, OIDCState.Unknown);
}

/** The app's site, whose camera and microphone answers the desktop app keeps. */
export function appSite(entry: WidgetAppEntry): string | null {
    return originOf(entry.content.url);
}

/** The camera and microphone answers for the app's site, or undefined when this platform keeps none. */
export async function rememberedMediaForApp(entry: WidgetAppEntry): Promise<RememberedMedia | undefined> {
    const platform = PlatformPeg.get();
    const site = appSite(entry);
    if (!platform?.supportsWidgetMediaPermissions() || !site) return undefined;
    return (await platform.getWidgetMediaPermissions())[site] ?? {};
}

export async function forgetMediaForApp(entry: WidgetAppEntry, permission: WidgetMediaPermission): Promise<void> {
    const site = appSite(entry);
    if (site) await PlatformPeg.get()?.setWidgetMediaPermission(site, permission, null);
}
