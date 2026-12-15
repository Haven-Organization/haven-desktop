/*
 * Haven apps framework - multiple accounts: the composer's account button. The avatar of the
 * account that sends in this room, at the left of the composer; its menu lists every account,
 * greyed out where it can't send here (Secondary Sync off for it, or not in the room). Choosing one
 * other than the room's default is remembered for the room (sendAs.ts).
 */

import React, { type JSX, useEffect, useState, useSyncExternalStore } from "react";
import { IconButton, Menu, MenuItem, Tooltip } from "@vector-im/compound-web";
import CheckIcon from "@vector-im/compound-design-tokens/assets/web/icons/check";
import { type Room } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { MULTI_ACCOUNT_LAB, type StoredAccount } from "./accounts";
import { useAccounts } from "./useAccounts";
import { AccountAvatar, AccountUserId } from "./AccountsMenuItem";
import { onBorrowedRoomsChanged } from "./borrowedRooms";
import { getSender, isAccountEnabled, isAccountInRoom, onSendAsChanged, refreshJoinedRooms, setSender } from "./sendAs";

function subscribe(listener: () => void): () => void {
    const a = onSendAsChanged(listener);
    const b = onBorrowedRoomsChanged(listener);
    return () => {
        a();
        b();
    };
}

export function SendAsButton({ room }: { room: Room }): JSX.Element | null {
    const client = useMatrixClientContext();
    const enabled = useSettingValue(MULTI_ACCOUNT_LAB);
    const accounts = useAccounts();
    const [open, setOpen] = useState(false);
    const sender = useSyncExternalStore(subscribe, () => getSender(client, room.roomId));
    // Re-render when what the accounts are in becomes known.
    const [, setTick] = useState(0);
    useEffect(() => subscribe(() => setTick((t) => t + 1)), []);

    useEffect(() => {
        if (!open) return;
        for (const account of accounts) if (account.userId !== client.getUserId()) void refreshJoinedRooms(account);
    }, [open, accounts, client]);

    if (!enabled || accounts.length < 2) return null;
    const senderAccount = accounts.find((a) => a.userId === sender) ?? { userId: sender, dbPrefix: "" };

    /** Why an account can't send here, or undefined if it can. */
    const unavailable = (account: StoredAccount): string | undefined => {
        if (account.userId !== client.getUserId() && !isAccountEnabled(account))
            return `Secondary Sync is off for ${account.userId}`;
        const inRoom = isAccountInRoom(client, account.userId, room.roomId);
        if (inRoom === false) return `${account.userId} is not in room`;
        if (inRoom === undefined && account.userId !== client.getUserId())
            return `Checking whether ${account.userId} is in room…`;
        return undefined;
    };

    const choose = (account: StoredAccount): void => {
        setSender(client, room.roomId, account.userId).catch((e) =>
            logger.error(`Couldn't choose ${account.userId} to send in ${room.roomId}`, e),
        );
    };

    return (
        <Menu
            open={open}
            onOpenChange={setOpen}
            title="Send as"
            showTitle
            side="top"
            align="start"
            trigger={
                // The button itself must be the trigger (a Tooltip around it would take the
                // menu's open handlers instead): IconButton has its own tooltip.
                <IconButton
                    className="haven_SendAsButton"
                    size="32px"
                    tooltip={`Sending as ${sender}`}
                    aria-label={`Sending as ${sender}`}
                >
                    <AccountAvatar account={senderAccount} size="24px" />
                </IconButton>
            }
        >
            {accounts.map((account) => {
                const reason = unavailable(account);
                const item = (
                    <MenuItem
                        key={account.userId}
                        // Not a disabled <button> when greyed out: those get no hover, so no tooltip.
                        as={reason ? "div" : "button"}
                        className="haven_AccountMenuRow"
                        role="menuitemradio"
                        aria-checked={account.userId === sender}
                        disabled={!!reason}
                        Icon={
                            <span className="haven_AccountsMenuItem_avatar">
                                <AccountAvatar account={account} />
                            </span>
                        }
                        label={account.displayName || account.userId}
                        hideChevron
                        onSelect={(e) => {
                            if (reason) e.preventDefault();
                            else choose(account);
                        }}
                    >
                        <AccountUserId userId={account.userId} />
                        <span className="haven_AccountMenuRow_end">
                            {account.userId === sender && <CheckIcon width="20px" height="20px" aria-hidden />}
                        </span>
                    </MenuItem>
                );
                return reason ? (
                    <Tooltip key={account.userId} description={reason} placement="right">
                        {item}
                    </Tooltip>
                ) : (
                    item
                );
            })}
        </Menu>
    );
}
