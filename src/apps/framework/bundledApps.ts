/*
 * Haven apps framework - widgets and games the host gives everyone ("haven.apps.bundled" in
 * config.json), with no room to join first. See docs/configure.md.
 *
 * They're defined by the config alone: a user's account data only has their own choices about them
 * (pins, hiding, and appSettings.ts), so the host can change or drop them at any time.
 */

import { logger } from "matrix-js-sdk/src/logger";

import { mediaFromMxc } from "../../../element-web/apps/web/src/customisations/Media";
import { getBridgeWidgetsUrl, getBundledAppsConfig, isAppEnabled } from "./config";
import { type GameAppEntry } from "./gameApps/gameApps";
import { type WidgetAppEntry } from "./widgetApps/widgetApps";
import { widgetTemplate } from "./widgetApps/widgetTemplate";
import { relayOrigin } from "./worldRelay/policy";

export function bundledAppId(configId: string): string {
    return `bundled:${configId}`;
}

const str = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() ? value.trim() : undefined;

/** An absolute http(s) (or the desktop app's own) URL for a file served with Haven or elsewhere. */
function webUrl(value: string): string | undefined {
    try {
        const url = new URL(value, window.location.href);
        if (url.protocol === "https:" || url.protocol === "http:" || url.origin === window.location.origin) {
            return url.toString();
        }
    } catch {
        // Not a URL.
    }
    return undefined;
}

function iconUrl(value: string | undefined): string | undefined {
    if (!value) return undefined;
    if (value.startsWith("mxc://")) return mediaFromMxc(value).getSquareThumbnailHttp(64) ?? undefined;
    return webUrl(value);
}

function gameFrom(id: string, e: Record<string, unknown>): GameAppEntry | undefined {
    const name = str(e.name);
    const url = str(e.url);
    if (!name || !url) return undefined;
    const web = url.startsWith("mxc://") ? undefined : webUrl(url);
    if (!web && !url.startsWith("mxc://")) return undefined;
    const path = url.split(/[?#]/)[0];
    return {
        id: bundledAppId(id),
        name,
        source: web ? { kind: "web", url: web } : { kind: "mxc", url },
        icon: iconUrl(str(e.icon)),
        flash: (typeof e.flash === "boolean" ? e.flash : /\.swf$/i.test(path)) || undefined,
        fileName: web ? decodeURIComponent(path.slice(path.lastIndexOf("/") + 1)) || undefined : undefined,
        bundled: true,
        defaultMoves: { kind: "account" },
    };
}

const BRIDGE_WIDGET_NAME = /^[a-z0-9]{1,32}$/;

/**
 * The page of a bridge widget built into Haven (scripts/fetch-bridge-widgets.sh), on an origin of
 * its own, or undefined when this app has none to give. Widgets are given allow-same-origin, so on
 * Haven's own origin one could reach the user's session.
 */
export function bridgeWidgetPage(name: string): string | undefined {
    if (!BRIDGE_WIDGET_NAME.test(name)) return undefined;
    if (window.electron) return `haven-widget://${name}/index.html`;
    const configured = getBridgeWidgetsUrl();
    if (!configured) return undefined;
    let url: URL;
    try {
        url = new URL(configured.replaceAll("{name}", name), window.location.href);
    } catch {
        logger.warn("haven.bridge_widgets_url isn't a URL; using the bridges' own pages");
        return undefined;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    if (url.origin === window.location.origin) {
        logger.warn("haven.bridge_widgets_url must be on another origin; using the bridges' own pages");
        return undefined;
    }
    url.search = "";
    url.hash = "";
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    return url.href + "index.html";
}

function widgetFrom(id: string, e: Record<string, unknown>): WidgetAppEntry | undefined {
    const name = str(e.name);
    const url = str(e.url);
    if (!name || !url || !/^https?:\/\//i.test(url)) return undefined;
    const data = e.data && typeof e.data === "object" && !Array.isArray(e.data) ? (e.data as object) : undefined;
    const bundle = str(e.bundle);
    const page = bundle ? bridgeWidgetPage(bundle) : undefined;
    if (bundle && !BRIDGE_WIDGET_NAME.test(bundle)) logger.warn(`Ignoring the bundle of ${id}: not a widget name`);
    return {
        id: bundledAppId(id),
        content: {
            type: str(e.widget_type) ?? "m.custom",
            // A bridge widget's copy takes the parameters the bridge's own page does.
            url: page ? `${page}?user=$matrix_user_id&theme=$theme` : widgetTemplate(url),
            name,
            ...(data ? { data } : {}),
            ...(str(e.avatar) ? { avatar_url: str(e.avatar) } : {}),
            // The copy's code is loaded after its page (from the bridge, or the copy's own), so it
            // isn't listening yet when the page has loaded: what it may do is asked once it says
            // it's ready (content_loaded), or it never gets anything, such as opening Matrix links.
            ...(page ? { waitForIframeLoad: false } : {}),
        },
        bundled: true,
        ...(e.world_relay === true && relayOrigin(url) ? { worldRelay: true as const } : {}),
        ...(page ? { bridgeWidget: bundle, hostedUrl: widgetTemplate(url) } : {}),
    };
}

interface Bundled {
    games: GameAppEntry[];
    widgets: WidgetAppEntry[];
}

let readFrom: unknown[] | undefined;
let bundled: Bundled = { games: [], widgets: [] };

function read(): Bundled {
    const config = getBundledAppsConfig();
    // The config is one object for the whole session: entries keep their identity between reads.
    if (config === readFrom) return bundled;
    const next: Bundled = { games: [], widgets: [] };
    const ids = new Set<string>();
    for (const value of config) {
        const e = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
        const id = str(e.id);
        const game = id && e.type === "game" ? gameFrom(id, e) : undefined;
        const widget = id && e.type === "widget" ? widgetFrom(id, e) : undefined;
        if (!id || ids.has(id) || (!game && !widget)) {
            logger.warn("Ignoring an entry of haven.apps.bundled that isn't a widget or game", value);
            continue;
        }
        ids.add(id);
        if (game) next.games.push(game);
        if (widget) next.widgets.push(widget);
    }
    readFrom = config;
    bundled = next;
    return bundled;
}

/** The games the host bundles, unless it has games turned off. */
export function getBundledGames(): GameAppEntry[] {
    return isAppEnabled("games") ? read().games : [];
}

/** The widgets the host bundles, unless it has widgets turned off. */
export function getBundledWidgets(): WidgetAppEntry[] {
    return isAppEnabled("widgets") ? read().widgets : [];
}

/** Forgets what was read from the config (for tests). */
export function resetBundledApps(): void {
    readFrom = undefined;
}
