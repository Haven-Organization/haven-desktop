/*
 * Haven: tells the app's own requests from those of sites embedded in it, which Electron's webRequest
 * handlers see as well. Requests of the main process come from no frame, as a site's service worker's
 * do, so they carry a secret, which media-auth.ts takes off again.
 */

import { randomUUID } from "node:crypto";

const HEADER = "X-Haven-Internal";
const SECRET = randomUUID();

export const internalRequestHeaders = (): Record<string, string> => ({ [HEADER]: SECRET });

/** Whether a request is the main process's own, and its headers without the secret. */
export function takeInternalHeader(headers: Record<string, string>): {
    isInternal: boolean;
    headers: Record<string, string>;
} {
    // Electron's fetch puts names in lower case.
    const isHeader = (name: string): boolean => name.toLowerCase() === HEADER.toLowerCase();
    const entries = Object.entries(headers);
    return {
        isInternal: entries.some(([name, value]) => isHeader(name) && value === SECRET),
        headers: Object.fromEntries(entries.filter(([name]) => !isHeader(name))),
    };
}

interface FrameLike {
    readonly origin: string;
}

/** Whether a frame is one of Haven's own pages (or a frame or window of theirs without a page of its own). */
export function isOwnFrame(frame: FrameLike | null | undefined): boolean {
    try {
        return frame?.origin === "vector://vector";
    } catch {
        // It's gone.
        return false;
    }
}
