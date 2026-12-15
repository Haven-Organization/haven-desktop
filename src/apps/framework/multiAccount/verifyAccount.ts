/*
 * Haven apps framework - multiple accounts: whether an account's session here is verified, and
 * verifying one that isn't (signing in normally verifies it, but that step can be skipped).
 *
 * The primary uses Element's own Verify this device dialog. Another account is verified in place
 * with its recovery key: its cross-signing keys come from its secret storage and sign its device,
 * as Element's recovery key path does for the primary. Verifying with another device needs the
 * account to be the primary.
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { MatrixClientPeg } from "../../../../element-web/apps/web/src/MatrixClientPeg";
import Modal from "../../../../element-web/apps/web/src/Modal";
import SetupEncryptionDialog from "../../../../element-web/apps/web/src/components/views/dialogs/security/SetupEncryptionDialog";
import AccessSecretStorageDialog, {
    type KeyParams,
} from "../../../../element-web/apps/web/src/components/views/dialogs/security/AccessSecretStorageDialog";
import { makeInputToKey } from "../../../../element-web/apps/web/src/SecurityManager";
import { type StoredAccount } from "./accounts";
import { createAccountClient, getSecondaryClient, provideSecretStorageKey } from "./secondarySync";

/**
 * Runs `fn` with a client for the account: the primary's, its Secondary Sync client, or else a
 * client opened just for this and closed after.
 */
async function withAccountClient<T>(
    account: StoredAccount,
    fn: (client: MatrixClient) => Promise<T>,
): Promise<T | undefined> {
    const primary = MatrixClientPeg.get();
    if (primary?.getUserId() === account.userId) return fn(primary);
    const running = getSecondaryClient(account.userId);
    if (running) return fn(running);
    const client = await createAccountClient(account);
    if (!client) return undefined;
    try {
        return await fn(client);
    } finally {
        client.stopClient();
    }
}

/** Whether the account's session here is verified (cross-signed by the account), or undefined if unknown. */
export async function isAccountVerified(account: StoredAccount): Promise<boolean | undefined> {
    if (!account.deviceId) return undefined;
    return withAccountClient(account, async (client) => {
        const status = await client.getCrypto()?.getDeviceVerificationStatus(account.userId, account.deviceId!);
        return status ? status.crossSigningVerified : undefined;
    });
}

export type VerifyResult = "verified" | "cancelled" | "no_recovery";

/**
 * Verifies the account's session. The primary through Element's dialog; another account with its
 * recovery key ("no_recovery" if it has none set up, so it has to be verified as the primary).
 */
export async function verifyAccount(account: StoredAccount): Promise<VerifyResult> {
    const primary = MatrixClientPeg.get();
    if (primary?.getUserId() === account.userId) {
        const { finished } = Modal.createDialog(SetupEncryptionDialog);
        await finished;
        return (await isAccountVerified(account)) ? "verified" : "cancelled";
    }

    const result = await withAccountClient(account, async (client): Promise<VerifyResult> => {
        const crypto = client.getCrypto();
        if (!crypto) throw new Error("Encryption isn't available for this account");
        // Only from secret storage: without the keys there, setting up cross-signing would make
        // new keys, resetting the account's identity.
        const status = await crypto.getCrossSigningStatus();
        const defaultKey = await client.secretStorage.getKey();
        if (!status.privateKeysInSecretStorage || !defaultKey) return "no_recovery";
        const [keyId, keyInfo] = defaultKey;

        const inputToKey = makeInputToKey(keyInfo);
        const { finished } = Modal.createDialog(AccessSecretStorageDialog, {
            keyInfo,
            checkPrivateKey: async (input: KeyParams) =>
                client.secretStorage.checkKey(await inputToKey(input), keyInfo),
        });
        const [keyParams] = await finished;
        if (!keyParams) return "cancelled";

        const provided = provideSecretStorageKey(account.userId, keyId, await inputToKey(keyParams));
        try {
            await crypto.bootstrapCrossSigning({
                authUploadDeviceSigningKeys: async () => {
                    throw new Error("Not uploading new cross-signing keys while verifying");
                },
            });
            if (await crypto.getKeyBackupInfo()) {
                await crypto.loadSessionBackupPrivateKeyFromSecretStorage();
                await crypto.checkKeyBackupAndEnable();
            }
        } finally {
            provided.clear();
        }
        // Older messages: a syncing client fetches them all now; otherwise they're fetched from the
        // backup as they're needed.
        if (client === getSecondaryClient(account.userId)) {
            crypto.restoreKeyBackup().catch((e) => logger.warn(`Couldn't restore ${account.userId}'s key backup`, e));
        }
        const verified = await crypto.getDeviceVerificationStatus(account.userId, account.deviceId!);
        return verified?.crossSigningVerified ? "verified" : "cancelled";
    });
    return result ?? "cancelled";
}
