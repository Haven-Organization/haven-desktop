/*
 * Haven apps framework - multiple accounts: the "Accounts" submenu of the user menu (top left),
 * above "All settings". Lists the user's accounts (clicking one makes it the Primary Sync account,
 * reloading Haven), then Manage Accounts and Add Account. Only with the feature_haven_multi_account
 * lab on.
 */

import React, { type JSX, useEffect } from "react";
import { MenuItem, SubMenu } from "@vector-im/compound-web";
import UserProfileIcon from "@vector-im/compound-design-tokens/assets/web/icons/user-profile";
import UserAddIcon from "@vector-im/compound-design-tokens/assets/web/icons/user-add";
import SettingsIcon from "@vector-im/compound-design-tokens/assets/web/icons/settings";
import CheckIcon from "@vector-im/compound-design-tokens/assets/web/icons/check";
import { logger } from "matrix-js-sdk/src/logger";

import BaseAvatar from "../../../../element-web/apps/web/src/components/views/avatars/BaseAvatar";
import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { UserTab } from "../../../../element-web/apps/web/src/components/views/dialogs/UserTab";
import { type OpenToTabPayload } from "../../../../element-web/apps/web/src/dispatcher/payloads/OpenToTabPayload";
import { MULTI_ACCOUNT_LAB, beginAddAccount, switchPrimary, type StoredAccount } from "./accounts";
import { noteSignedInAccount, useAccounts } from "./useAccounts";

/** An account's avatar at menu-icon size. */
export function AccountAvatar({ account, size = "24px" }: { account: StoredAccount; size?: string }): JSX.Element {
    const client = useMatrixClientContext();
    const url = account.avatarUrl ? (client.mxcUrlToHttp(account.avatarUrl, 96, 96, "crop") ?? undefined) : undefined;
    return <BaseAvatar name={account.displayName || account.userId} idName={account.userId} url={url} size={size} />;
}

/** `text` cut down to `max` characters by taking out its middle ("glowersclub…tdog"). */
export function middleEllipsis(text: string, max: number): string {
    if (text.length <= max) return text;
    const head = Math.ceil((max - 1) / 2);
    return text.slice(0, head) + "…" + text.slice(text.length - (max - 1 - head));
}

const MAX_LOCALPART = 18;
const MAX_SERVER = 20;

/** A user ID short enough for a menu row: a long localpart and a long server each lose their middle. */
export function shortUserId(userId: string): string {
    const colon = userId.indexOf(":");
    if (colon < 0) return middleEllipsis(userId, MAX_LOCALPART + MAX_SERVER);
    return `@${middleEllipsis(userId.slice(1, colon), MAX_LOCALPART)}:${middleEllipsis(userId.slice(colon + 1), MAX_SERVER)}`;
}

/** The user ID under an account's name in its menu row, shortened if it's long (in full on hover). */
export function AccountUserId({ userId }: { userId: string }): JSX.Element {
    const short = shortUserId(userId);
    return (
        <span className="haven_AccountMenuRow_userId" title={short === userId ? undefined : userId}>
            {short}
        </span>
    );
}

/** Opens Settings > Account on its Manage Accounts screen. */
export function openManageAccounts(): void {
    defaultDispatcher.dispatch<OpenToTabPayload>({
        action: Action.ViewUserSettings,
        initialTabId: UserTab.Account,
        props: { initialManageAccounts: true },
    });
}

export function AccountsMenuItem(): JSX.Element | null {
    const enabled = useSettingValue(MULTI_ACCOUNT_LAB);
    const client = useMatrixClientContext();
    const accounts = useAccounts();
    const myUserId = client.getUserId();

    useEffect(() => {
        if (enabled) void noteSignedInAccount(client);
    }, [enabled, client]);

    if (!enabled) return null;

    const onSwitch = (account: StoredAccount): void => {
        if (account.userId === myUserId) return;
        switchPrimary(account.userId).catch((e) => logger.error("Couldn't switch accounts", e));
    };

    return (
        <SubMenu trigger={<MenuItem as="button" Icon={UserProfileIcon} label="Accounts" onSelect={null} />}>
            {accounts.map((account) => (
                <MenuItem
                    key={account.userId}
                    as="button"
                    className="haven_AccountMenuRow"
                    role="menuitemradio"
                    aria-checked={account.userId === myUserId}
                    Icon={
                        // A wrapper takes the menu's icon class (BaseAvatar doesn't pass it on), so
                        // the avatar gets the same gap before the name as the other items' icons.
                        <span className="haven_AccountsMenuItem_avatar">
                            <AccountAvatar account={account} />
                        </span>
                    }
                    label={account.displayName || account.userId}
                    hideChevron
                    onSelect={() => onSwitch(account)}
                >
                    <AccountUserId userId={account.userId} />
                    <span className="haven_AccountMenuRow_end">
                        {account.userId === myUserId && <CheckIcon width="20px" height="20px" aria-hidden />}
                    </span>
                </MenuItem>
            ))}
            <MenuItem as="button" Icon={SettingsIcon} label="Manage Accounts" onSelect={openManageAccounts} />
            <MenuItem
                as="button"
                Icon={UserAddIcon}
                label="Add Account"
                onSelect={() => void beginAddAccount().catch((e) => logger.error("Couldn't add an account", e))}
            />
        </SubMenu>
    );
}
