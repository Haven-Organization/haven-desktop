/*
 * Haven: what sites embedded in the app (widgets, players) may use. Electron lets every frame use
 * everything unless told otherwise. Haven's own pages keep that; a site in a frame gets what's
 * harmless, and the rest after the user is asked, or not at all. Games have rules of their own
 * (webxdc-sandbox.ts).
 */

import { isWebxdcPermissionRequest } from "./webxdc-sandbox.js";

/** Nothing here reaches the user's devices, data or other apps. */
const HARMLESS = new Set([
    "automatic-fullscreen",
    "background-fetch",
    "background-sync",
    "clipboard-sanitized-write",
    "display-capture", // has a picker of its own
    "fullscreen",
    "keyboardLock",
    "mediaKeySystem",
    "persistent-storage",
    "pointerLock",
    "screen-wake-lock",
    "sensors",
    "speaker-selection",
    "storage-access",
]);

/** Asked about. */
const ASK = new Set(["local-network", "local-network-access", "loopback-network", "media", "openExternal"]);

const REFUSED_FOR_MS = 60_000;
/** An answer quicker than this was meant for something else. */
const TOO_QUICK_MS = 700;

export interface PermissionDetails {
    requestingUrl?: string;
    securityOrigin?: string;
    mediaTypes?: ("video" | "audio")[];
    mediaType?: "video" | "audio" | "unknown";
    externalURL?: string;
}

/**
 * Whether a request or check is for the camera or microphone, which upstream's widget media permissions
 * (media-permissions.ts) decide: asked about in the app, saved per site, and managed in Security settings.
 * Screen capture without a picker stays here.
 */
export function isCameraOrMicrophone(permission: string, details: PermissionDetails): boolean {
    if (permission !== "media") return false;
    if (details.mediaTypes) return details.mediaTypes.length > 0;
    return details.mediaType !== undefined;
}

/** Whether a URL is one of Haven's own pages. */
export function isOwnUrl(url: string | undefined): boolean {
    try {
        const { protocol, host } = new URL(url ?? "");
        return protocol === "vector:" && host === "vector";
    } catch {
        return false;
    }
}

/** The site asking, or undefined for a frame without one, which gets nothing. */
function siteOf(details: PermissionDetails): string | undefined {
    try {
        const { protocol, origin } = new URL(details.requestingUrl || details.securityOrigin || "");
        return protocol === "https:" || protocol === "http:" ? origin : undefined;
    } catch {
        return undefined;
    }
}

/** What's asked for, as separate things to say yes to. */
function wants(permission: string, details: PermissionDetails): string[] {
    if (permission === "media") {
        const types = details.mediaTypes ?? [];
        return types.length ? types.map((type) => `media:${type}`) : ["media:screen"];
    }
    if (permission === "openExternal") return [`openExternal:${details.externalURL}`];
    return ["network"];
}

function question(permission: string, details: PermissionDetails): string {
    if (permission === "media") {
        const types = details.mediaTypes ?? [];
        // A screen can be captured with no picker to choose it in.
        if (!types.length) return "share your screen";
        if (types.length === 1) return types[0] === "audio" ? "use your microphone" : "use your camera";
        return "use your microphone and camera";
    }
    if (permission === "openExternal") {
        return `open this link in another app?\n\n${String(details.externalURL).slice(0, 300)}`;
    }
    return "connect to other devices on your network";
}

export class EmbedPermissions {
    /** What sites were let use, until Haven is closed. */
    private readonly granted = new Set<string>();
    private readonly refusedAt = new Map<string, number>();
    private asking = false;

    /** @param ask - asks the user whether `site` may do something. */
    public constructor(
        private readonly ask: (message: string, window: unknown) => Promise<boolean>,
        private readonly now: () => number = Date.now,
    ) {}

    /** Whether a permission is there already, without asking. */
    public check(permission: string, requestingOrigin: string, details: PermissionDetails): boolean {
        const url = details.requestingUrl || details.securityOrigin || requestingOrigin;
        if (isOwnUrl(url)) return true;
        if (HARMLESS.has(permission)) return true;
        if (isWebxdcPermissionRequest(url)) return false;
        const site = siteOf({ requestingUrl: url });
        if (!site || permission !== "media") return false;
        return details.mediaType === "audio" || details.mediaType === "video"
            ? this.granted.has(`${site} media:${details.mediaType}`)
            : this.granted.has(`${site} media:audio`) || this.granted.has(`${site} media:video`);
    }

    public async request(permission: string, details: PermissionDetails, window?: unknown): Promise<boolean> {
        const url = details.requestingUrl || details.securityOrigin;
        if (isWebxdcPermissionRequest(url)) return false;
        if (isOwnUrl(url)) return true;
        if (HARMLESS.has(permission)) return true;
        const site = siteOf(details);
        if (!site || !ASK.has(permission)) return false;

        const keys = wants(permission, details).map((what) => `${site} ${what}`);
        // Screens and links are another question each time.
        const remember = permission !== "openExternal" && !keys.includes(`${site} media:screen`);
        if (remember && keys.every((key) => this.granted.has(key))) return true;
        const refusal = `${site} ${permission}`;
        const refusedAt = this.refusedAt.get(refusal);
        if (refusedAt !== undefined && this.now() - refusedAt < REFUSED_FOR_MS) return false;
        // One question at a time.
        if (this.asking) return false;
        this.asking = true;
        try {
            let yes: boolean;
            let askedAt: number;
            do {
                askedAt = this.now();
                const what = question(permission, details);
                yes = await this.ask(`Let ${site} ${what}${what.includes("?") ? "" : "?"}`, window);
            } while (yes && this.now() - askedAt < TOO_QUICK_MS);
            if (!yes) this.refusedAt.set(refusal, this.now());
            else if (remember) for (const key of keys) this.granted.add(key);
            return yes;
        } finally {
            this.asking = false;
        }
    }
}
