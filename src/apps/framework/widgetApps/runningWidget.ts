/*
 * Haven apps framework - the widget a widget app runs, as Element's widget code takes it, and how
 * that code (WidgetMessaging.ts, ElementWidgetDriver.ts) knows it's one of the user's apps.
 *
 * Which widgets those are is kept apart from the widgets themselves: a room's widget is whatever
 * its state says, so nothing in it can be taken as Haven's word.
 */

import { type IWidget } from "matrix-widget-api";

import { type IApp } from "../../../../element-web/apps/web/src/stores/WidgetStore";
import WidgetUtils from "../../../../element-web/apps/web/src/utils/WidgetUtils";
import { WidgetPermissionStore } from "../../../../element-web/apps/web/src/stores/widgets/WidgetPermissionStore";
import { type WidgetAppEntry } from "./widgetApps";
import { relayOrigin } from "../worldRelay/policy";
import { typeWithoutRoom } from "./widgetTemplate";

export interface RunningWidgetApp {
    appId: string;
    /** The room it runs in, or null for none: then it has no room at all, not whichever is on screen. */
    roomId: string | null;
    /** Bundled by the host. */
    bundled?: true;
    /** The site its world relay is for (worldRelay/host.tsx), if it has one. */
    relayOrigin?: string;
    /**
     * One of the bridge widgets built into Haven, by its bundle's name ("fediverse", "bluesky" or
     * "nostr"): it may know who the user is, and do what bridgeWidgetCapabilities.ts lists, without
     * asking. Only ever from the host's bundled list.
     */
    bridgeWidget?: string;
}

const running = new WeakMap<object, RunningWidgetApp>();

/** The widget app a widget being run is, if it's one. */
export function runningWidgetApp(widget: IWidget | IApp): RunningWidgetApp | undefined {
    return running.get(widget);
}

/** Whether a widget being run is one the host bundles. Nothing the widget says of itself counts. */
export function isBundledWidgetApp(widget: object): boolean {
    return !!running.get(widget)?.bundled;
}

/**
 * A bundled app's icon from the host's config, other than an mxc:// one: on the web, or (a path
 * such as "app-icons/nostr.png") a file served with Haven, which needs no other server. Only the
 * host's own config can point an icon at these.
 */
export function bundledIconUrl(avatar: string): string | undefined {
    if (avatar.startsWith("https://")) return avatar;
    try {
        const url = new URL(avatar, window.location.href);
        return url.origin === window.location.origin ? url.toString() : undefined;
    } catch {
        return undefined;
    }
}

/**
 * The widget to run for an app. Its id is Haven's own, one for each room, as what the user lets a
 * widget do is remembered by its id, and letting it in one room isn't letting it in another.
 */
export function widgetToRun(entry: WidgetAppEntry, roomId: string | null, userId: string): IApp {
    const { content } = entry;
    const widget = WidgetUtils.makeAppConfig(
        `haven_${entry.id}${roomId ? `_${roomId}` : ""}`,
        { ...content, type: roomId ? content.type : typeWithoutRoom(content.type) } as IApp,
        // As if the user had set it themselves: they chose to have it in their apps.
        userId,
        roomId ?? undefined,
        // Not a room's event, but not none either, which Element takes for a widget of its own.
        roomId ? `$haven-widget-app` : undefined,
    );
    // A bundled app comes from Haven's own config, so it loads without asking, as a widget Element
    // makes itself does. One the user added is kept in account data, which the homeserver could
    // change, so it's asked about like any other widget.
    if (entry.bundled) WidgetPermissionStore.trustDefinition(widget);
    const origin = entry.bundled && entry.worldRelay ? relayOrigin(content.url) : undefined;
    running.set(widget, {
        appId: entry.id,
        roomId,
        ...(entry.bundled ? { bundled: true } : {}),
        ...(origin ? { relayOrigin: origin } : {}),
        ...(entry.bundled && entry.bridgeWidget ? { bridgeWidget: entry.bridgeWidget } : {}),
    });
    return widget;
}
