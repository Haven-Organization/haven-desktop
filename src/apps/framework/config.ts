import SdkConfig from "../../../element-web/apps/web/src/SdkConfig";
import SettingsStore from "../../../element-web/apps/web/src/settings/SettingsStore";

/**
 * Shape of Haven's own "haven" config.json block — kept out of stock Element's IConfigOptions
 * schema entirely (see README's Configuration section for why), so this is read via an untyped
 * escape hatch rather than SdkConfig's normal typed accessor.
 */
interface HavenAppsConfig {
    /** Master switch: false disables every app regardless of any per-app entry below. */
    enabled?: boolean;
    /**
     * true starts every user with apps turned off in Settings > Apps, until they turn them on.
     * Unlike `enabled: false`, it's only a default: apps stay in the build, for anyone who wants them.
     */
    off_by_default?: boolean;
    /** Widgets and games the host gives everyone (see bundledApps.ts). */
    bundled?: unknown[];
    /** Per-app override, keyed by the app's own stable id (HavenApp.id, e.g. "social"). */
    [appId: string]: { enabled?: boolean } | boolean | unknown[] | undefined;
}

export type BlockquoteStyle = "stock" | "greentext";

interface HavenConfig {
    apps?: HavenAppsConfig;
    /** How a message line starting with "> " renders. Defaults to stock Element's own normal
     * blockquote if absent/unrecognized — "greentext" opts into the imageboard-style green,
     * unboxed rendering instead (see socialSlashCommands.ts's toGreentextHTML). */
    blockquote_style?: BlockquoteStyle;
    /**
     * Where webxdc and Flash games run in the web app: a site of its own (not Haven's) serving the
     * files in webapp/webxdc-sandbox/. "{id}" in it is replaced by each game's own id, to give every
     * game a hostname of its own. Without it, games run in the sandbox bundled with Haven. The
     * desktop app has its own sandbox and ignores this.
     */
    webxdc_sandbox_url?: string;
    /**
     * Where the web app's bridge widgets (bundled apps with a "bundle") are served from: a site of
     * its own (not Haven's) serving the files in webapp/bridge-widgets/. "{name}" in it is replaced by
     * the widget's name, to give each a hostname of its own. Without it, the web app opens those
     * apps' "url" (the bridge's own page) instead. The desktop app serves them itself and ignores this.
     */
    bridge_widgets_url?: string;
    /**
     * "Translate with <site>" on messages in other languages (see translation/). `enabled: false`
     * turns it off for everyone, removing its buttons and settings. `default_service` is the site
     * used until a user picks one (a built-in id such as "google", a `services` id, or "off").
     * `services` adds sites of the host's own: `{ id, name, url }`, with "{text}", "{target}" and
     * optionally "{source}" in the url.
     */
    translation?: { enabled?: boolean; default_service?: string; services?: unknown[] };
}

function getHavenConfig(): HavenConfig {
    return (SdkConfig.get() as unknown as { haven?: HavenConfig }).haven ?? {};
}

/** Whether the given Haven app id should be available at all, per the "haven.apps" config block. */
export function isAppEnabled(appId: string): boolean {
    const apps = getHavenConfig().apps;
    if (!apps) return true;
    if (apps.enabled === false) return false;

    const perApp = apps[appId];
    if (typeof perApp === "object" && perApp !== null && !Array.isArray(perApp)) {
        return perApp.enabled !== false;
    }
    return true;
}

/** Whether users start with apps turned off in Settings > Apps, per "haven.apps.off_by_default". */
export function appsOffByDefault(): boolean {
    return getHavenConfig().apps?.off_by_default === true;
}

/** The "haven.apps.bundled" config list, as written. */
export function getBundledAppsConfig(): unknown[] {
    const bundled = getHavenConfig().apps?.bundled;
    return Array.isArray(bundled) ? bundled : [];
}

/** Per the "haven.webxdc_sandbox_url" config value, or undefined when it isn't set. */
export function getWebxdcSandboxUrl(): string | undefined {
    const url = getHavenConfig().webxdc_sandbox_url;
    return typeof url === "string" && url ? url : undefined;
}

/** Per the "haven.bridge_widgets_url" config value, or undefined when it isn't set. */
export function getBridgeWidgetsUrl(): string | undefined {
    const url = getHavenConfig().bridge_widgets_url;
    return typeof url === "string" && url ? url : undefined;
}

/** Whether the host allows message translation, per "haven.translation.enabled" (default true). */
export function isTranslationAllowedByHost(): boolean {
    return getHavenConfig().translation?.enabled !== false;
}

/** The "haven.translation" config block's site settings. */
export function getHostTranslationConfig(): { defaultService?: string; services: unknown[] } {
    const translation = getHavenConfig().translation;
    return {
        defaultService: typeof translation?.default_service === "string" ? translation.default_service : undefined,
        services: Array.isArray(translation?.services) ? translation.services : [],
    };
}

/** Per the "haven.blockquote_style" config value — defaults to "stock" if absent/unrecognized. */
export function getHostBlockquoteStyle(): BlockquoteStyle {
    return getHavenConfig().blockquote_style === "greentext" ? "greentext" : "stock";
}

/**
 * How a line starting with "> " renders in what this user sends: their own choice from Settings >
 * Preferences > Composer ("Haven.blockquoteStyle") if they've made one, otherwise the host's.
 */
export function getBlockquoteStyle(): BlockquoteStyle {
    const own = SettingsStore.getValue("Haven.blockquoteStyle");
    return own === "stock" || own === "greentext" ? own : getHostBlockquoteStyle();
}
