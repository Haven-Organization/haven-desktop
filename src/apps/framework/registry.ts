import { type HavenApp } from "./types";
import { socialApp } from "../social/app";
import { isAppEnabled } from "./config";
import { MatrixClientPeg } from "../../../element-web/apps/web/src/MatrixClientPeg";
import { getBundledDuplicates, getWidgetApps } from "./widgetApps/widgetAppRegistry";
import { getGameApps } from "./gameApps/gameAppRegistry";
import { isAppShownByUser } from "./appPreferences";

/** Every app pluggable into Haven's UserMenu apps list and space bar, before config filtering. */
const ALL_HAVEN_APPS: HavenApp[] = [socialApp];

/** The "haven.apps" config key that turns off adding room widgets to the apps list. */
export const WIDGET_APPS_CONFIG_KEY = "widgets";
/** Config key (haven.apps.games) for adding shared webxdc and Flash games to Apps (gameApps/). */
export const GAME_APPS_CONFIG_KEY = "games";

/**
 * Haven's built-in apps, per the "haven.apps" config: the ones with their own settings pages (see
 * AppsUserSettingsTab.tsx). The user's widget apps aren't included; see getLaunchableApps.
 */
export function getEnabledApps(): HavenApp[] {
    return ALL_HAVEN_APPS.filter((app) => isAppEnabled(app.id));
}

/** Whether users can add room widgets to their apps, per the "haven.apps" config. */
export function widgetAppsEnabled(): boolean {
    return isAppEnabled(WIDGET_APPS_CONFIG_KEY);
}

export function gameAppsEnabled(): boolean {
    return isAppEnabled(GAME_APPS_CONFIG_KEY);
}

/** Whether the host allows any kind of app at all, so Settings has an Apps tab. */
export function anyAppsAllowedByHost(): boolean {
    return getEnabledApps().length > 0 || widgetAppsEnabled() || gameAppsEnabled();
}

/**
 * Every app the host allows and the user has: built-in apps, then the user's widget apps, then
 * their game apps. Includes the ones the user hid or turned off (see appPreferences.ts), so
 * Settings > Apps can list them; everywhere else uses getLaunchableApps.
 */
export function getAllApps(): HavenApp[] {
    const client = MatrixClientPeg.get();
    const widgetApps = widgetAppsEnabled() ? getWidgetApps(client) : [];
    const gameApps = gameAppsEnabled() ? getGameApps(client) : [];
    return [...getEnabledApps(), ...widgetApps, ...gameApps];
}

/** getAllApps, less what the user hid or turned off. */
function getOpenableApps(): HavenApp[] {
    const client = MatrixClientPeg.get();
    return getAllApps().filter((app) => isAppShownByUser(client, app.id));
}

/**
 * The apps shown as another app everywhere but Settings > Apps, each with that app's id: widgets
 * the user added that the host also bundles, while the bundled one is shown.
 */
export function getMergedAppIds(): Map<string, string> {
    const client = MatrixClientPeg.get();
    const merged = new Map<string, string>();
    for (const [id, bundledId] of getBundledDuplicates(client)) {
        if (isAppShownByUser(client, bundledId)) merged.set(id, bundledId);
    }
    return merged;
}

/** The id an app is shown under: the app it's merged into (getMergedAppIds), or its own. */
export function shownAppId(id: string, merged = getMergedAppIds()): string {
    return merged.get(id) ?? id;
}

/** The ids shown as this app: its own and those of the apps merged into it. */
export function idsShownAs(id: string): string[] {
    return [id, ...[...getMergedAppIds()].filter(([, into]) => into === id).map(([from]) => from)];
}

/** Everything the apps picker and space bar can open, with each app once (see getMergedAppIds). */
export function getLaunchableApps(): HavenApp[] {
    const merged = getMergedAppIds();
    return getOpenableApps().filter((app) => !merged.has(app.id));
}

/** Pinned app ids as the space bar shows them: a merged app's pin is the app it's merged into. */
export function shownPinnedIds(pinnedIds: string[]): string[] {
    const merged = getMergedAppIds();
    return [...new Set(pinnedIds.map((id) => shownAppId(id, merged)))];
}

// These still find a merged app, so its page opens from anything that links to it.
export function getApp(id: string): HavenApp | undefined {
    return getOpenableApps().find((app) => app.id === id);
}

export function getAppByHomeAction(action: string): HavenApp | undefined {
    return getOpenableApps().find((app) => app.homeAction === action);
}
