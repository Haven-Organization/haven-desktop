/*
 * Haven apps framework - multiple accounts: Settings > Account's "Multi-Account" section, and the
 * Manage Accounts screen it opens (also reached from the user menu's Accounts submenu).
 */

import React, { type JSX, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { IconButton, Menu, MenuItem } from "@vector-im/compound-web";
import { OverflowHorizontalIcon } from "@vector-im/compound-design-tokens/assets/web/icons";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { logger } from "matrix-js-sdk/src/logger";

import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import Field from "../../../../element-web/apps/web/src/components/views/elements/Field";
import Modal from "../../../../element-web/apps/web/src/Modal";
import QuestionDialog from "../../../../element-web/apps/web/src/components/views/dialogs/QuestionDialog";
import LogoutDialog from "../../../../element-web/apps/web/src/components/views/dialogs/LogoutDialog";
import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { SettingLevel } from "../../../../element-web/apps/web/src/settings/SettingLevel";
import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { SettingsSection } from "../../../../element-web/apps/web/src/components/views/settings/shared/SettingsSection";
import { SettingsSubsection } from "../../../../element-web/apps/web/src/components/views/settings/shared/SettingsSubsection";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import ToggleSwitch from "../../../../element-web/apps/web/src/components/views/elements/ToggleSwitch";
import BaseAvatar from "../../../../element-web/apps/web/src/components/views/avatars/BaseAvatar";
import Spinner from "../../../../element-web/apps/web/src/components/views/elements/Spinner";
import {
    beginAddAccount,
    removeAccount,
    setAccountShortcut,
    setSecondaryEnabled,
    setSecondaryRoom,
    switchPrimary,
    type StoredAccount,
} from "./accounts";
import { fetchOtherRooms, type OtherRoom } from "./otherRooms";
import { onBorrowedRoomsChanged } from "./borrowedRooms";
import { getSecondarySyncMethod } from "./secondarySync";
import { noteSignedInAccount, useAccounts } from "./useAccounts";
import { AccountAvatar } from "./AccountsMenuItem";
import { isAccountVerified, verifyAccount } from "./verifyAccount";
import ErrorDialog from "../../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import TextInputDialog from "../../../../element-web/apps/web/src/components/views/dialogs/TextInputDialog";
import withValidation from "../../../../element-web/apps/web/src/components/views/elements/Validation";
import { normalizeShortcut, shortcutProblem } from "./shortcuts";

/** Settings > Account's Multi-Account section. */
export function MultiAccountSection({ onManage }: { onManage: () => void }): JSX.Element {
    const method = useSettingValue("Haven.secondarySyncMethod");
    return (
        <SettingsSection heading="Multi-Account">
            <SettingsSubsection
                heading="Accounts"
                description="Switch between your accounts, add another one, or choose which rooms of your other accounts show here."
            >
                <div>
                    <AccessibleButton kind="primary_outline" onClick={onManage}>
                        Manage Accounts
                    </AccessibleButton>
                </div>
            </SettingsSubsection>
            <SettingsSubsection
                heading="Secondary Sync Method"
                description="How the rooms of your other accounts that you show here are kept up to date. Legacy Sync is used instead when an account's homeserver doesn't support Sliding Sync."
            >
                <Field
                    element="select"
                    id="haven_MultiAccount_syncMethod"
                    className="haven_MultiAccount_syncMethod"
                    label="Secondary Sync Method"
                    value={method}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                        void SettingsStore.setValue(
                            "Haven.secondarySyncMethod",
                            null,
                            SettingLevel.DEVICE,
                            e.target.value === "legacy" ? "legacy" : "sliding",
                        )
                    }
                >
                    <option value="sliding">Sliding Sync</option>
                    <option value="legacy">Legacy Sync</option>
                </Field>
            </SettingsSubsection>
        </SettingsSection>
    );
}

/**
 * The rooms a non-primary account is in that the primary isn't, each with a toggle for showing it
 * among the primary's rooms (Secondary Sync).
 */
function SecondaryRooms({ account }: { account: StoredAccount }): JSX.Element {
    const client = useMatrixClientContext();
    const [open, setOpen] = useState(false);
    const [rooms, setRooms] = useState<OtherRoom[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const turnedOn = useMemo(() => new Set(account.secondaryRooms ?? []), [account.secondaryRooms]);
    // The rooms that were on when the list was opened: it's ordered by these, so turning rooms on
    // and off doesn't move them while it's open (the next time it's opened, they're in place).
    const [onWhenOpened, setOnWhenOpened] = useState(turnedOn);
    useEffect(() => {
        if (open) setOnWhenOpened(new Set(account.secondaryRooms ?? []));
        // Only as it opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);
    // Re-render as rooms start syncing, for the status line.
    useSyncExternalStore(onBorrowedRoomsChanged, () => getSecondarySyncMethod(account.userId));
    const method = getSecondarySyncMethod(account.userId);

    const enabled = !!account.secondaryEnabled;

    // Listing the rooms connects to the account, so only once it's turned on.
    useEffect(() => {
        if (!enabled || !open || rooms) return;
        let cancelled = false;
        fetchOtherRooms(account).then(
            (r) => !cancelled && setRooms(r),
            (e) => {
                logger.error(`Couldn't list the rooms of ${account.userId}`, e);
                if (!cancelled) setError(String(e?.message ?? e));
            },
        );
        return () => {
            cancelled = true;
        };
    }, [enabled, open, rooms, account]);

    const primaryIsIn = (roomId: string): boolean =>
        client.store.getRoom(roomId)?.getMyMembership() === KnownMembership.Join;
    const lowerQuery = query.trim().toLowerCase();
    // Rooms the primary is in too are listed (already synced, so on and not changeable), after
    // the rest; rooms that were on when the list opened come first.
    const rank = (roomId: string): number => (primaryIsIn(roomId) ? 2 : onWhenOpened.has(roomId) ? 0 : 1);
    const shown = (rooms ?? [])
        .filter((r) => !lowerQuery || r.name.toLowerCase().includes(lowerQuery) || r.roomId.includes(lowerQuery))
        .sort((a, b) => rank(a.roomId) - rank(b.roomId));

    const status = !enabled
        ? "Off. Haven doesn't connect to this account while another one is primary."
        : turnedOn.size
          ? `${turnedOn.size} room${turnedOn.size === 1 ? "" : "s"} shown` +
            (method ? `, using ${method === "sliding" ? "Sliding Sync" : "Legacy Sync"}` : "")
          : "On. No rooms shown yet.";

    return (
        <div className="haven_ManageAccounts_secondary">
            <div className="haven_ManageAccounts_secondaryHeader">
                <span className="haven_ManageAccounts_secondaryStatus">
                    <strong>Secondary Sync:</strong> {status}
                </span>
                {enabled && (
                    <AccessibleButton kind="link_inline" onClick={() => setOpen(!open)}>
                        {open ? "Hide rooms" : "Choose rooms"}
                    </AccessibleButton>
                )}
                <ToggleSwitch
                    checked={enabled}
                    title={`Secondary Sync for ${account.userId}`}
                    onChange={(on) => {
                        setSecondaryEnabled(account.userId, on);
                        if (!on) setOpen(false);
                    }}
                />
            </div>
            {enabled && open && (
                <>
                    <p className="haven_ManageAccounts_secondaryHelp">
                        Rooms {account.userId} is in. The ones you turn on show in your room list. Rooms your primary
                        account is in too are already there.
                    </p>
                    {error ? (
                        <p className="haven_ManageAccounts_secondaryError">Couldn't load the rooms: {error}</p>
                    ) : !rooms ? (
                        <Spinner />
                    ) : (
                        <>
                            <Field
                                id={`haven_ManageAccounts_search_${account.userId}`}
                                label="Search rooms"
                                value={query}
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQuery(e.target.value)}
                            />
                            <div className="haven_ManageAccounts_roomList">
                                {shown.map((room) => (
                                    <div key={room.roomId} className="haven_ManageAccounts_room">
                                        <BaseAvatar
                                            name={room.name}
                                            idName={room.roomId}
                                            url={
                                                room.avatarUrl
                                                    ? (client.mxcUrlToHttp(room.avatarUrl, 64, 64, "crop") ?? undefined)
                                                    : undefined
                                            }
                                            size="28px"
                                        />
                                        <span className="haven_ManageAccounts_roomName" title={room.roomId}>
                                            {room.name}
                                        </span>
                                        {primaryIsIn(room.roomId) ? (
                                            <ToggleSwitch
                                                checked
                                                disabled
                                                title={`Show ${room.name}`}
                                                tooltip="Already synced: your primary account is in this room too"
                                                onChange={() => {}}
                                            />
                                        ) : (
                                            <ToggleSwitch
                                                checked={turnedOn.has(room.roomId)}
                                                title={`Show ${room.name}`}
                                                onChange={(on) => setSecondaryRoom(account.userId, room.roomId, on)}
                                            />
                                        )}
                                    </div>
                                ))}
                                {!shown.length && (
                                    <p className="haven_ManageAccounts_secondaryHelp">
                                        {lowerQuery ? "No rooms match." : "It isn't in any rooms."}
                                    </p>
                                )}
                            </div>
                        </>
                    )}
                </>
            )}
        </div>
    );
}

function AccountRow({ account, isPrimary }: { account: StoredAccount; isPrimary: boolean }): JSX.Element {
    const [busy, setBusy] = useState(false);
    const name = account.displayName || account.userId;
    // Checked for the primary and for accounts with Secondary Sync on (an account that's off isn't
    // contacted at all).
    const checkable = isPrimary || !!account.secondaryEnabled;
    const [verified, setVerified] = useState<boolean | undefined>(undefined);
    useEffect(() => {
        setVerified(undefined);
        if (!checkable) return;
        let cancelled = false;
        isAccountVerified(account)
            .then((v) => !cancelled && setVerified(v))
            .catch((e) => logger.warn(`Couldn't check whether ${account.userId} is verified`, e));
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [checkable, account.userId, account.deviceId]);

    const onVerify = async (): Promise<void> => {
        setBusy(true);
        try {
            const result = await verifyAccount(account);
            if (result === "verified") setVerified(true);
            if (result === "no_recovery") {
                const { finished } = Modal.createDialog(QuestionDialog, {
                    title: `Verify ${name}`,
                    description: (
                        <p>
                            {account.userId} has no recovery key set up, so it can only be verified from another of its
                            sessions. Make it your primary account to do that?
                        </p>
                    ),
                    button: "Make primary",
                });
                const [ok] = await finished;
                if (ok) return onMakePrimary();
            }
        } catch (e) {
            logger.error(`Couldn't verify ${account.userId}`, e);
            Modal.createDialog(ErrorDialog, {
                title: `Couldn't verify ${name}`,
                description: e instanceof Error ? e.message : String(e),
            });
        }
        setBusy(false);
    };

    const onMakePrimary = (): void => {
        setBusy(true);
        switchPrimary(account.userId).catch((e) => {
            logger.error("Couldn't switch accounts", e);
            setBusy(false);
        });
    };

    const onRemove = async (): Promise<void> => {
        if (isPrimary) {
            // The normal sign out (with its key backup checks); the next account then takes over.
            Modal.createDialog(LogoutDialog);
            return;
        }
        const { finished } = Modal.createDialog(QuestionDialog, {
            title: `Remove ${name}?`,
            description: (
                <p>
                    This signs {account.userId} out of Haven and deletes what Haven keeps for it on this device,
                    including its encryption keys. Make sure its key backup is set up if you want to read its encrypted
                    messages again later.
                </p>
            ),
            button: "Remove",
            danger: true,
        });
        const [ok] = await finished;
        if (!ok) return;
        setBusy(true);
        await removeAccount(account.userId).catch((e) => logger.error("Couldn't remove an account", e));
        setBusy(false);
    };

    const onSetShortcut = async (): Promise<void> => {
        const validator = withValidation<void, string | undefined>({
            deriveData: async ({ value }) =>
                value?.trim() ? shortcutProblem(normalizeShortcut(value), account.userId) : undefined,
            rules: [{ key: "shortcut", test: (_, problem) => !problem, invalid: (problem) => problem ?? null }],
        });
        const { finished } = Modal.createDialog(TextInputDialog, {
            title: `Shortcut for ${name}`,
            description: (
                <p>
                    Type a slash and the shortcut before a message, such as <code>/q Hello</code>, to send that message
                    as {account.userId}. Leave it empty to remove the shortcut.
                </p>
            ),
            value: account.shortcut ? `/${account.shortcut}` : "",
            placeholder: "/q",
            button: "Save",
            validator,
        });
        const [ok, text] = await finished;
        if (!ok) return;
        const shortcut = normalizeShortcut(text ?? "");
        // The dialog checked it; checked again in case another account took it meanwhile.
        if (shortcut && shortcutProblem(shortcut, account.userId)) return;
        setAccountShortcut(account.userId, shortcut || undefined);
    };

    return (
        <div className="haven_ManageAccounts_account">
            <div className="haven_ManageAccounts_row">
                <AccountAvatar account={account} size="40px" />
                <div className="haven_ManageAccounts_text">
                    <span className="haven_ManageAccounts_name">
                        {name}
                        {isPrimary && <span className="haven_ManageAccounts_badge">Primary</span>}
                        {verified === false && (
                            <span className="haven_ManageAccounts_badge haven_ManageAccounts_badge--unverified">
                                Not verified
                            </span>
                        )}
                    </span>
                    <span className="haven_ManageAccounts_userId">
                        {account.userId}
                        {account.shortcut && (
                            <span className="haven_ManageAccounts_shortcut" title="Shortcut">
                                /{account.shortcut}
                            </span>
                        )}
                    </span>
                </div>
                {verified === false && (
                    <AccessibleButton kind="primary" onClick={() => void onVerify()} disabled={busy}>
                        Verify
                    </AccessibleButton>
                )}
                <AccountOptions
                    name={name}
                    busy={busy}
                    isPrimary={isPrimary}
                    hasShortcut={!!account.shortcut}
                    onMakePrimary={onMakePrimary}
                    onSetShortcut={() => void onSetShortcut()}
                    onRemove={() => void onRemove()}
                />
            </div>
            {!isPrimary && <SecondaryRooms account={account} />}
        </div>
    );
}

/** An account's "..." menu on the Manage Accounts screen. */
function AccountOptions({
    name,
    busy,
    isPrimary,
    hasShortcut,
    onMakePrimary,
    onSetShortcut,
    onRemove,
}: {
    name: string;
    busy: boolean;
    isPrimary: boolean;
    hasShortcut: boolean;
    onMakePrimary: () => void;
    onSetShortcut: () => void;
    onRemove: () => void;
}): JSX.Element {
    const [open, setOpen] = useState(false);
    return (
        <Menu
            open={open}
            onOpenChange={setOpen}
            title={`Options for ${name}`}
            side="bottom"
            align="end"
            trigger={
                <IconButton size="32px" tooltip="Options" aria-label={`Options for ${name}`} disabled={busy}>
                    <OverflowHorizontalIcon />
                </IconButton>
            }
        >
            {!isPrimary && <MenuItem label="Make primary" onSelect={onMakePrimary} hideChevron />}
            <MenuItem label={hasShortcut ? "Change shortcut" : "Set shortcut"} onSelect={onSetShortcut} hideChevron />
            <MenuItem label={isPrimary ? "Sign out" : "Remove"} kind="critical" onSelect={onRemove} hideChevron />
        </Menu>
    );
}

/** The Manage Accounts screen, in place of Settings > Account's own content. */
export function ManageAccounts({ onBack }: { onBack: () => void }): JSX.Element {
    const client = useMatrixClientContext();
    const accounts = useAccounts();
    const myUserId = client.getUserId();

    useEffect(() => {
        void noteSignedInAccount(client);
    }, [client]);

    return (
        <SettingsSection heading="Manage Accounts">
            <div className="haven_ManageAccounts_backBar">
                <AccessibleButton kind="primary_outline" onClick={onBack}>
                    ← Back
                </AccessibleButton>
            </div>
            <p className="haven_ManageAccounts_intro">
                Your Primary account is the one Haven signs in to and syncs everything for. Making another account
                primary reloads Haven.
            </p>
            <div className="haven_ManageAccounts_list">
                {accounts.map((account) => (
                    <AccountRow key={account.userId} account={account} isPrimary={account.userId === myUserId} />
                ))}
            </div>
            <div>
                <AccessibleButton
                    kind="primary"
                    onClick={() => void beginAddAccount().catch((e) => logger.error("Couldn't add an account", e))}
                >
                    Add Account
                </AccessibleButton>
            </div>
        </SettingsSection>
    );
}
