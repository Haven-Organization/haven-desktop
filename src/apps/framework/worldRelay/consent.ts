/*
 * Haven - what the user has said about apps' world relays, on this device. Kept here rather than in
 * account data: one device saying yes doesn't speak for the others.
 */

export type Consent = "allowed" | "denied";

const key = (userId: string, appId: string, what: string): string => `haven_world_relay|${what}|${userId}|${appId}`;

const listeners = new Set<() => void>();

/** Another of Haven's tabs changed it. */
window.addEventListener("storage", (ev) => {
    if (ev.key === null || ev.key.startsWith("haven_world_relay|")) for (const listener of [...listeners]) listener();
});

function read(k: string): string | null {
    try {
        return localStorage.getItem(k);
    } catch {
        return null;
    }
}

function write(k: string, value: string | null): void {
    try {
        if (value === null) localStorage.removeItem(k);
        else localStorage.setItem(k, value);
    } catch {
        // Asked again next time.
    }
    for (const listener of [...listeners]) listener();
}

/** What the user said for this site, or undefined when they haven't. Another site is another question. */
export function getConsent(userId: string, appId: string, origin: string): Consent | undefined {
    const value = read(key(userId, appId, "consent"));
    if (value === `allowed ${origin}`) return "allowed";
    return value === "denied" ? "denied" : undefined;
}

export function setConsent(userId: string, appId: string, origin: string, consent: Consent | undefined): void {
    write(
        key(userId, appId, "consent"),
        consent === "allowed" ? `allowed ${origin}` : consent === "denied" ? "denied" : null,
    );
}

export function skipsPublicJoins(userId: string, appId: string): boolean {
    return read(key(userId, appId, "publicJoins")) === "1";
}

export function setSkipPublicJoins(userId: string, appId: string, skip: boolean): void {
    write(key(userId, appId, "publicJoins"), skip ? "1" : null);
}

/** Calls `listener` whenever any of it changes here. Returns the unsubscribe function. */
export function onConsentChange(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
