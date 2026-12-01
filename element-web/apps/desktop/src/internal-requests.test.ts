/*
 * Haven: tests for telling the app's own requests from embedded sites'.
 */

import { describe, expect, it } from "vitest";

import { internalRequestHeaders, isOwnFrame, takeInternalHeader } from "./internal-requests";

describe("internal requests", () => {
    it("knows the main process's own, and takes the secret off", () => {
        expect(takeInternalHeader({ ...internalRequestHeaders(), Accept: "*" })).toEqual({
            isInternal: true,
            headers: { Accept: "*" },
        });
        expect(takeInternalHeader({ "X-Haven-Internal": "guess" })).toEqual({ isInternal: false, headers: {} });
        const [secret] = Object.values(internalRequestHeaders());
        expect(takeInternalHeader({ "x-haven-internal": secret })).toEqual({ isInternal: true, headers: {} });
        expect(takeInternalHeader({}).isInternal).toBe(false);
    });

    it("knows Haven's own frames", () => {
        expect(isOwnFrame({ origin: "vector://vector" })).toBe(true);
        expect(isOwnFrame({ origin: "https://site.example" })).toBe(false);
        expect(isOwnFrame({ origin: "null" })).toBe(false);
        expect(isOwnFrame(null)).toBe(false);
        expect(
            isOwnFrame({
                get origin(): string {
                    throw new Error("gone");
                },
            }),
        ).toBe(false);
    });
});
