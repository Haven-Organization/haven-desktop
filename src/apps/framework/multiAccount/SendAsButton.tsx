/*
 * Haven apps framework - multiple accounts: the composer's account button. The avatar of the
 * account that sends in this room, at the left of the composer; its menu lists every account,
 * greyed out where it can't send here (Secondary Sync off for it, or not in the room). Choosing one
 * other than the room's default is remembered for the room (sendAs.ts).
 * The primary can always be chosen in a room it's in, to go back to it, even where it may not send.
 *
 * Given `value` and `onChoose` instead of a room, it picks from all the accounts and remembers
 * nothing (Social's composers with a "Post to" picker).
 */

import React, { type JSX, type RefObject, useEffect, useImperativeHandle, useReducer, useState } from "react";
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
import { getSender, mayAccountSend, onSendAsChanged, refreshJoinedRooms, setSender, whyCantSendAs } from "./sendAs";

function subscribe(listener: () => void): () => void {
    const a = onSendAsChanged(listener);
    const b = onBorrowedRoomsChanged(listener);
    return () => {
        a();
        b();
    };
}

/** Re-renders when who sends in a room, or which rooms the accounts are in, may have changed. */
export function useSendersVersion(): number {
    const [version, bump] = useReducer((n: number) => n + 1, 0);
    useEffect(() => subscribe(bump), []);
    return version;
}

/** Opens an account button's menu from elsewhere in its composer. */
export interface SendAsMenuHandle {
    open: () => void;
}

interface RoomProps {
    room: Room;
    /** Whether an account that's in the room may send here. By default, whether it may send messages. */
    canSend?: (userId: string) => boolean;
    /** What an account that may not can't do here. */
    action?: string;
    value?: undefined;
    onChoose?: undefined;
}

interface ChoiceProps {
    room?: undefined;
    canSend?: undefined;
    action?: undefined;
    value: string;
    onChoose: (userId: string) => void;
}

type Props = (RoomProps | ChoiceProps) & {
    menuRef?: RefObject<SendAsMenuHandle | null>;
    /** The account the message being typed goes out as instead, when it starts with its shortcut. */
    shortcutSender?: string;
};

export function SendAsButton({
    room,
    canSend = (userId) => !room || mayAccountSend(room, userId),
    action = "send messages",
    value,
    onChoose,
    menuRef,
    shortcutSender,
}: Props): JSX.Element | null {
    const client = useMatrixClientContext();
    const enabled = useSettingValue(MULTI_ACCOUNT_LAB);
    const accounts = useAccounts();
    const [open, setOpen] = useState(false);
    useImperativeHandle(menuRef, () => ({ open: () => setOpen(true) }), []);
    useSendersVersion();
    const chosen = room ? getSender(client, room.roomId) : value;
    const sender = shortcutSender ?? chosen;

    useEffect(() => {
        if (!open) return;
        for (const account of accounts) if (account.userId !== client.getUserId()) void refreshJoinedRooms(account);
    }, [open, accounts, client]);

    if (!enabled || accounts.length < 2) return null;
    const senderAccount = accounts.find((a) => a.userId === sender) ?? { userId: sender, dbPrefix: "" };

    /** Why an account can't send here, or undefined if it can. */
    const unavailable = (account: StoredAccount): string | undefined =>
        room ? whyCantSendAs(client, room, account, canSend, action) : undefined;
    const label = shortcutSender
        ? `Sending this message as ${sender} (/${senderAccount.shortcut})`
        : `Sending as ${sender}`;

    const choose = (account: StoredAccount): void => {
        if (!room) {
            onChoose(account.userId);
            return;
        }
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
                    type="button" // Social's composers are forms, which it mustn't submit
                    className="haven_SendAsButton"
                    size="32px"
                    tooltip={label}
                    aria-label={label}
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
                        aria-checked={account.userId === chosen}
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
                            {account.userId === chosen && <CheckIcon width="20px" height="20px" aria-hidden />}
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
