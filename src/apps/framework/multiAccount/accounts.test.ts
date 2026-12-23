// @vitest-environment happy-dom
/*
 * The account store behind the multi-account lab: each account's session is saved and put back
 * whole, and each account keeps its own databases.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const idb = new Map<string, unknown>();
vi.mock("../../../../element-web/apps/web/src/utils/StorageAccess", () => ({
    getIDBFactory: () => undefined,
    idbLoad: async (_table: string, key: string) => idb.get(key),
    idbSave: async (_table: string, key: string, value: unknown) => void idb.set(key, value),
    idbDelete: async (_table: string, key: string) => void idb.delete(key),
}));

import {
    addingAccountFrom,
    beginAddAccount,
    cancelAbandonedAddAccount,
    cancelAddAccount,
    cryptoStorePrefix,
    currentDbPrefix,
    listAccounts,
    recordSignedInAccount,
    signedInSession,
    switchPrimary,
    syncStoreName,
    takeOverAfterSignOut,
} from "./accounts";

const reload = vi.fn();

function signIn(userId: string, token: string): void {
    localStorage.setItem("mx_user_id", userId);
    localStorage.setItem("mx_device_id", `${userId}-device`);
    localStorage.setItem("mx_hs_url", "https://example.org");
    localStorage.setItem("mx_has_access_token", "true");
    idb.set("mx_access_token", { ciphertext: token });
    recordSignedInAccount({ userId, deviceId: `${userId}-device`, hsUrl: "https://example.org" });
}

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    idb.clear();
    reload.mockReset();
    Object.defineProperty(window, "location", { value: { reload }, configurable: true });
});

describe("multi-account store", () => {
    it("names the first account's databases as standard and an added one's with its prefix", () => {
        expect(syncStoreName()).toBe("riot-web-sync");
        expect(cryptoStorePrefix()).toBeUndefined();
        localStorage.setItem("haven_db_prefix", "haven-2");
        expect(syncStoreName()).toBe("haven-2-riot-web-sync");
        expect(cryptoStorePrefix()).toBe("haven-2");
    });

    it("adds an account with fresh databases, and switches back and forth with each session whole", async () => {
        signIn("@a:example.org", "token-a");
        await beginAddAccount();
        expect(reload).toHaveBeenCalled();
        expect(localStorage.getItem("mx_user_id")).toBeNull();
        expect(idb.get("mx_access_token")).toBeUndefined();
        expect(currentDbPrefix()).toBe("haven-2");
        expect(addingAccountFrom()).toBe("@a:example.org");

        signIn("@b:example.org", "token-b");
        expect(addingAccountFrom()).toBeNull();
        expect(listAccounts().map((a) => [a.userId, a.dbPrefix])).toEqual([
            ["@a:example.org", ""],
            ["@b:example.org", "haven-2"],
        ]);

        await switchPrimary("@a:example.org");
        expect(localStorage.getItem("mx_user_id")).toBe("@a:example.org");
        expect(idb.get("mx_access_token")).toEqual({ ciphertext: "token-a" });
        expect(currentDbPrefix()).toBe("");

        await switchPrimary("@b:example.org");
        expect(localStorage.getItem("mx_user_id")).toBe("@b:example.org");
        expect(idb.get("mx_access_token")).toEqual({ ciphertext: "token-b" });
        expect(currentDbPrefix()).toBe("haven-2");
    });

    it("goes back to the account it started from when adding one is cancelled", async () => {
        signIn("@a:example.org", "token-a");
        await beginAddAccount();
        await cancelAddAccount();
        expect(localStorage.getItem("mx_user_id")).toBe("@a:example.org");
        expect(idb.get("mx_access_token")).toEqual({ ciphertext: "token-a" });
        expect(currentDbPrefix()).toBe("");
        expect(listAccounts().map((a) => a.userId)).toEqual(["@a:example.org"]);
    });

    it("cancels an Add Account left unfinished by an earlier run, but not one this run is in", async () => {
        signIn("@a:example.org", "token-a");
        await beginAddAccount();

        // This run's own reloads (to the sign-in screen, back from the provider) keep it.
        expect(await cancelAbandonedAddAccount(false)).toBe(false);
        expect(addingAccountFrom()).toBe("@a:example.org");

        // A restart (sessionStorage gone) on the sign-in screen goes back to the account.
        sessionStorage.clear();
        // ...except when returning with the provider's result.
        expect(await cancelAbandonedAddAccount(true)).toBe(false);
        expect(await cancelAbandonedAddAccount(false)).toBe(true);
        expect(addingAccountFrom()).toBeNull();
        expect(localStorage.getItem("mx_user_id")).toBe("@a:example.org");
        expect(idb.get("mx_access_token")).toEqual({ ciphertext: "token-a" });
    });

    it("lets the next account take over when the primary signs out", async () => {
        signIn("@a:example.org", "token-a");
        await beginAddAccount();
        signIn("@b:example.org", "token-b");
        // Sign-out cleared @b's session before this runs.
        localStorage.removeItem("mx_user_id");
        idb.delete("mx_access_token");

        expect(await takeOverAfterSignOut("@b:example.org")).toBe(true);
        expect(listAccounts().map((a) => a.userId)).toEqual(["@a:example.org"]);
        expect(localStorage.getItem("mx_user_id")).toBe("@a:example.org");
        expect(currentDbPrefix()).toBe("");
        expect(await takeOverAfterSignOut("@a:example.org")).toBe(false);
    });
});

describe("recording the signed-in account", () => {
    const prefixes = (): string[][] => listAccounts().map((a) => [a.userId, a.dbPrefix]);

    it("records nothing when Add Account starts while the profile loads", async () => {
        signIn("@a:example.org", "token-a");
        const since = signedInSession();
        await beginAddAccount();
        // The profile arrives after Add Account set the new account's databases.
        recordSignedInAccount({ userId: "@a:example.org", deviceId: "@a:example.org-device" }, since);
        expect(prefixes()).toEqual([["@a:example.org", ""]]);
        expect(addingAccountFrom()).toBe("@a:example.org");

        signIn("@b:example.org", "token-b");
        await switchPrimary("@a:example.org");
        expect(currentDbPrefix()).toBe("");
    });

    it("records nothing when a switch to another account starts while the profile loads", async () => {
        signIn("@a:example.org", "token-a");
        await beginAddAccount();
        signIn("@b:example.org", "token-b");
        const since = signedInSession();
        await switchPrimary("@a:example.org");
        recordSignedInAccount({ userId: "@b:example.org", deviceId: "@b:example.org-device" }, since);
        expect(prefixes()).toEqual([
            ["@a:example.org", ""],
            ["@b:example.org", "haven-2"],
        ]);
    });

    it("keeps an account's databases, unless it's a new sign-in", () => {
        signIn("@a:example.org", "token-a");
        localStorage.setItem("haven_db_prefix", "haven-2");
        recordSignedInAccount({ userId: "@a:example.org", deviceId: "@a:example.org-device", displayName: "A" });
        expect(prefixes()).toEqual([["@a:example.org", ""]]);
        expect(listAccounts()[0].displayName).toBe("A");

        recordSignedInAccount({ userId: "@a:example.org", deviceId: "NEWDEVICE" });
        expect(prefixes()).toEqual([["@a:example.org", "haven-2"]]);
    });
});

describe("Secondary Sync switches", () => {
    it("keeps an account's room choices while the account itself is off", async () => {
        const { setSecondaryEnabled, setSecondaryRoom } = await import("./accounts");
        localStorage.clear();
        recordSignedInAccount({ userId: "@b:example.org" });
        setSecondaryRoom("@b:example.org", "!room:example.org", true);
        expect(listAccounts()[0].secondaryEnabled).toBeUndefined();
        setSecondaryEnabled("@b:example.org", true);
        setSecondaryEnabled("@b:example.org", false);
        expect(listAccounts()[0]).toEqual(
            expect.objectContaining({ secondaryEnabled: false, secondaryRooms: ["!room:example.org"] }),
        );
    });
});
