/*
 * Haven: the Fediverse, Bluesky and Nostr widgets built into the app (the web app's
 * bridge-widgets/ files, see scripts/fetch-bridge-widgets.sh).
 *
 * Each is served at haven-widget://<name>/, an origin of its own: widgets are given
 * allow-same-origin, so one on the app's own origin could read the app's storage. They reach their
 * bridges and the sites they show over the network as any widget does.
 */

import path from "node:path";

export const BRIDGE_WIDGET_SCHEME = "haven-widget";

const NAME = /^[a-z0-9]{1,32}$/;

/** The file to serve for a haven-widget:// request, or undefined for one there's no file for. */
export function bridgeWidgetFile(requestUrl: string, webappPath: string): string | undefined {
    let url: URL;
    try {
        url = new URL(requestUrl);
    } catch {
        return undefined;
    }
    if (url.protocol !== `${BRIDGE_WIDGET_SCHEME}:` || !NAME.test(url.hostname)) return undefined;
    let file: string;
    try {
        file = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    } catch {
        return undefined;
    }
    const root = path.join(webappPath, "bridge-widgets", url.hostname);
    const target = path.normalize(path.join(root, file));
    return target.startsWith(root + path.sep) ? target : undefined;
}
