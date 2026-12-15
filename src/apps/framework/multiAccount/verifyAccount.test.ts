// @vitest-environment happy-dom
/*
 * Verifying another account in place with its recovery key, never by making new cross-signing keys.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const { primary, dialogResult, createDialog, provided, secondary } = vi.hoisted(() => {
    const dialogResult: { value: unknown } = { value: undefined };
    return {
        primary: {
            getUserId: () => "@primary:example.org",
            getCrypto: () => ({ getDeviceVerificationStatus: async () => ({ crossSigningVerified: true }) }),
        },
        dialogResult,
        createDialog: vi.fn((..._args: unknown[]) => ({ finished: Promise.resolve([dialogResult.value]) })),
        provided: [] as string[],
        secondary: { client: undefined as unknown },
    };
});
vi.mock("../../../../element-web/apps/web/src/MatrixClientPeg", () => ({ MatrixClientPeg: { get: () => primary } }));

vi.mock("../../../../element-web/apps/web/src/Modal", () => ({ default: { createDialog } }));
vi.mock("../../../../element-web/apps/web/src/components/views/dialogs/security/SetupEncryptionDialog", () => ({
    default: "SetupEncryptionDialog",
}));
vi.mock("../../../../element-web/apps/web/src/components/views/dialogs/security/AccessSecretStorageDialog", () => ({
    default: "AccessSecretStorageDialog",
}));
vi.mock("../../../../element-web/apps/web/src/SecurityManager", () => ({
    makeInputToKey: () => async () => new Uint8Array([1, 2, 3]),
}));

vi.mock("./secondarySync", () => ({
    getSecondaryClient: () => secondary.client,
    createAccountClient: async () => undefined,
    provideSecretStorageKey: (_userId: string, keyId: string) => {
        provided.push(keyId);
        return { clear: () => provided.splice(provided.indexOf(keyId), 1) };
    },
}));

import { verifyAccount } from "./verifyAccount";

const ACCOUNT = { userId: "@other:example.org", deviceId: "DEVICE", dbPrefix: "haven-2", secondaryEnabled: true };

function fakeClient(inSecretStorage: boolean) {
    let verified = false;
    const crypto = {
        getCrossSigningStatus: async () => ({ privateKeysInSecretStorage: inSecretStorage }),
        bootstrapCrossSigning: vi.fn(async () => {
            expect(provided).toEqual(["key1"]);
            verified = true;
        }),
        getKeyBackupInfo: async () => ({ version: "1" }),
        loadSessionBackupPrivateKeyFromSecretStorage: vi.fn(async () => {}),
        checkKeyBackupAndEnable: vi.fn(async () => null),
        restoreKeyBackup: vi.fn(async () => {}),
        getDeviceVerificationStatus: async () => ({ crossSigningVerified: verified }),
    };
    return {
        crypto,
        getCrypto: () => crypto,
        secretStorage: { getKey: async () => (inSecretStorage ? ["key1", { passphrase: undefined }] : null) },
        stopClient: vi.fn(),
    };
}

describe("verifyAccount", () => {
    beforeEach(() => {
        createDialog.mockClear();
        provided.length = 0;
    });

    it("verifies another account with its recovery key, then forgets the key", async () => {
        const client = fakeClient(true);
        secondary.client = client;
        dialogResult.value = { recoveryKey: "EsT..." };
        expect(await verifyAccount(ACCOUNT)).toBe("verified");
        expect(createDialog).toHaveBeenCalledWith("AccessSecretStorageDialog", expect.anything());
        expect(client.crypto.bootstrapCrossSigning).toHaveBeenCalled();
        expect(client.crypto.loadSessionBackupPrivateKeyFromSecretStorage).toHaveBeenCalled();
        expect(client.crypto.restoreKeyBackup).toHaveBeenCalled();
        expect(provided).toEqual([]);
    });

    it("never sets up cross-signing for an account without its keys in secret storage", async () => {
        const client = fakeClient(false);
        secondary.client = client;
        expect(await verifyAccount(ACCOUNT)).toBe("no_recovery");
        expect(createDialog).not.toHaveBeenCalled();
        expect(client.crypto.bootstrapCrossSigning).not.toHaveBeenCalled();
    });

    it("does nothing when the recovery key dialog is cancelled", async () => {
        const client = fakeClient(true);
        secondary.client = client;
        dialogResult.value = false;
        expect(await verifyAccount(ACCOUNT)).toBe("cancelled");
        expect(client.crypto.bootstrapCrossSigning).not.toHaveBeenCalled();
    });

    it("uses Element's own dialog for the primary", async () => {
        dialogResult.value = undefined;
        expect(await verifyAccount({ ...ACCOUNT, userId: "@primary:example.org" })).toBe("verified");
        expect(createDialog).toHaveBeenCalledWith("SetupEncryptionDialog");
    });
});
