/*
 * Haven apps framework - widget apps as HavenApps
 *
 * Turns widget apps (widgetApps.ts), the user's own and those the host bundles, into HavenApp
 * definitions, so the space bar, the apps picker and MatrixChat's page switching treat them like
 * built-in apps. The definitions are cached by app id, and each widget app keeps one Component for
 * as long as it exists: a new component type on every lookup would remount the widget (and reload
 * its iframe) on any render.
 */

import React, { lazy, type ComponentType, type JSX } from "react";
import { ExtensionsIcon } from "@vector-im/compound-design-tokens/assets/web/icons";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { mediaFromMxc } from "../../../../element-web/apps/web/src/customisations/Media";
import { type HavenApp } from "../types";
import { getBundledWidgets } from "../bundledApps";
import { getWidgetAppEntries, isSameWidget, widgetAppHomeAction, type WidgetAppEntry } from "./widgetApps";
import { widgetIdentity } from "./widgetTemplate";
import { widgetAppName } from "./widgetAppName";

// Lazy for the same reason as Social's view (see social/app.ts): this file is imported at boot by
// the registry, and these pull in AppTile and the widget stores.
const LazyWidgetAppView = lazy(() => import("./WidgetAppView").then((m) => ({ default: m.WidgetAppView })));
const LazyWidgetSettings = lazy(() => import("./WidgetAppSettings").then((m) => ({ default: m.WidgetAppSettings })));

type Page = ComponentType<Record<string, never>>;
const components = new Map<string, { page: Page; settings: Page }>();
const apps = new Map<string, HavenApp>();

function componentsFor(appId: string): { page: Page; settings: Page } {
    let own = components.get(appId);
    if (!own) {
        const page = (): JSX.Element => <LazyWidgetAppView appId={appId} />;
        const settings = (): JSX.Element => <LazyWidgetSettings appId={appId} />;
        own = { page, settings };
        components.set(appId, own);
    }
    return own;
}

/** An app's icon, from its widget's avatar_url. */
export function imageFor(client: MatrixClient, entry: WidgetAppEntry): string | undefined {
    const avatar = entry.content.avatar_url;
    if (typeof avatar !== "string") return undefined;
    if (avatar.startsWith("mxc://")) return mediaFromMxc(avatar, client).getSquareThumbnailHttp(64) ?? undefined;
    // Only the host's own config can point an icon elsewhere: on the web, or (a path such as
    // "app-icons/nostr.png") to a file served with Haven, which needs no other server.
    if (!entry.bundled) return undefined;
    if (avatar.startsWith("https://")) return avatar;
    try {
        const url = new URL(avatar, window.location.href);
        return url.origin === window.location.origin ? url.toString() : undefined;
    } catch {
        return undefined;
    }
}

function appFor(client: MatrixClient, entry: WidgetAppEntry): HavenApp {
    const { id } = entry;
    const name = widgetAppName(entry);
    const image = imageFor(client, entry);
    const cached = apps.get(id);
    if (cached && cached.name === name && cached.image === image) return cached;

    const { page, settings } = componentsFor(id);
    const app: HavenApp = {
        id,
        name,
        Icon: ExtensionsIcon,
        image,
        homeAction: widgetAppHomeAction(id),
        Component: page,
        SettingsComponent: settings,
    };
    apps.set(id, app);
    return app;
}

/**
 * The user's widget apps that are a widget the host also bundles, each with the bundled app's id.
 * Adding it from a room on a device whose Haven doesn't bundle it (another host, or Haven Android)
 * would otherwise show it twice.
 */
export function getBundledDuplicates(client: MatrixClient | null | undefined): Map<string, string> {
    const duplicates = new Map<string, string>();
    if (!client) return duplicates;
    const bundled = getBundledWidgets();
    for (const entry of getWidgetAppEntries(client)) {
        const identity = widgetIdentity(entry.content.url as string);
        const match = bundled.find((b) => isSameWidget(b, identity));
        if (match) duplicates.set(entry.id, match.id);
    }
    return duplicates;
}

/** The widgets the host bundles, then the user's own, in the order they added them. */
export function getWidgetApps(client: MatrixClient | null | undefined): HavenApp[] {
    if (!client) return [];
    return [...getBundledWidgets(), ...getWidgetAppEntries(client)].map((entry) => appFor(client, entry));
}
