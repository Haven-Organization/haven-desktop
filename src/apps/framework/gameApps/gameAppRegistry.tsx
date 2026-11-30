/*
 * Haven apps framework - game apps as HavenApps
 *
 * Turns game apps (gameApps.ts), the user's own and those the host bundles, into HavenApp
 * definitions, as widgetAppRegistry.tsx does for widgets. Each keeps one Component for as long as it
 * exists: a new component type on every lookup would remount the game, restarting it, on any render.
 */

import React, { lazy, type ComponentType, type JSX } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { type HavenApp } from "../types";
import { getBundledGames } from "../bundledApps";
import { gameAppHomeAction, getGameAppEntries, type GameAppEntry } from "./gameApps";
import { GameControllerIcon } from "./GameControllerIcon";

// Lazy for the same reason as Social's view (see social/app.ts): this file is imported at boot by
// the registry, and these pull in the game player and its dialogs.
const LazyGameAppView = lazy(() => import("./GameAppView").then((m) => ({ default: m.GameAppView })));
const LazyGameSettings = lazy(() => import("./GameAppSettings").then((m) => ({ default: m.GameAppSettings })));

type Page = ComponentType<Record<string, never>>;
const components = new Map<string, { page: Page; settings: Page }>();
const apps = new Map<string, HavenApp>();

function componentsFor(appId: string): { page: Page; settings: Page } {
    let own = components.get(appId);
    if (!own) {
        const page = (): JSX.Element => <LazyGameAppView appId={appId} />;
        const settings = (): JSX.Element => <LazyGameSettings appId={appId} />;
        own = { page, settings };
        components.set(appId, own);
    }
    return own;
}

function appFor(entry: GameAppEntry): HavenApp {
    const { id } = entry;
    const cached = apps.get(id);
    if (cached && cached.name === entry.name && cached.image === entry.icon) return cached;

    const { page, settings } = componentsFor(id);
    const app: HavenApp = {
        id,
        name: entry.name,
        Icon: GameControllerIcon,
        image: entry.icon,
        homeAction: gameAppHomeAction(id),
        Component: page,
        SettingsComponent: settings,
    };
    apps.set(id, app);
    return app;
}

/** The games the host bundles, then the user's own, in the order they added them. */
export function getGameApps(client: MatrixClient | null | undefined): HavenApp[] {
    return [...getBundledGames(), ...(client ? getGameAppEntries(client) : [])].map(appFor);
}
