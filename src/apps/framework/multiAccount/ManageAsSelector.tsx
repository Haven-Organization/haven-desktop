/*
 * Haven apps framework - multiple accounts: Room Settings' account selector. When more than one of
 * the user's accounts is in the room, it picks which one manages the room's settings while the
 * dialog is open. It starts on the room's own account (the primary, or the account a borrowed room
 * is from), whatever each account may change, as the composer's account button does. Nothing is
 * remembered: the next time the dialog opens, it starts there again.
 */

import React, { type JSX, useEffect, useState } from "react";
import { Menu, MenuItem } from "@vector-im/compound-web";
import CheckIcon from "@vector-im/compound-design-tokens/assets/web/icons/check";
import ChevronDownIcon from "@vector-im/compound-design-tokens/assets/web/icons/chevron-down";
import { type Room } from "matrix-js-sdk/src/matrix";

import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { MULTI_ACCOUNT_LAB } from "./accounts";
import { useAccounts } from "./useAccounts";
import { AccountAvatar, AccountUserId } from "./AccountsMenuItem";
import { useSendersVersion } from "./SendAsButton";
import { accountsInRoom, refreshJoinedRooms } from "./sendAs";

interface Props {
    room: Room;
    /** The account managing the room. */
    value: string;
    onChange: (userId: string) => void;
}

export function ManageAsSelector({ room, value, onChange }: Props): JSX.Element | null {
    const client = useMatrixClientContext();
    const enabled = useSettingValue(MULTI_ACCOUNT_LAB);
    const accounts = useAccounts();
    const [open, setOpen] = useState(false);
    useSendersVersion();

    // Which rooms the other accounts are in, if not known yet.
    useEffect(() => {
        for (const account of accounts) if (account.userId !== client.getUserId()) void refreshJoinedRooms(account);
    }, [accounts, client]);

    if (!enabled) return null;
    const inRoom = accountsInRoom(client, room.roomId);
    if (inRoom.length < 2) return null;
    const accountOf = (userId: string): (typeof accounts)[number] =>
        accounts.find((a) => a.userId === userId) ?? { userId, dbPrefix: "" };
    const current = accountOf(value);

    return (
        <div className="haven_ManageAsSelector">
            <span className="haven_ManageAsSelector_label">Manage as</span>
            <Menu
                open={open}
                onOpenChange={setOpen}
                title="Manage as"
                side="bottom"
                align="start"
                trigger={
                    <button type="button" className="haven_ManageAsSelector_button" aria-label={`Managing as ${value}`}>
                        <AccountAvatar account={current} size="24px" />
                        <span className="haven_ManageAsSelector_name">{current.displayName || value}</span>
                        <AccountUserId userId={value} />
                        <ChevronDownIcon width="20px" height="20px" aria-hidden />
                    </button>
                }
            >
                {inRoom.map((userId) => {
                    const account = accountOf(userId);
                    return (
                        <MenuItem
                            key={userId}
                            className="haven_AccountMenuRow"
                            role="menuitemradio"
                            aria-checked={userId === value}
                            Icon={
                                <span className="haven_AccountsMenuItem_avatar">
                                    <AccountAvatar account={account} />
                                </span>
                            }
                            label={account.displayName || userId}
                            hideChevron
                            onSelect={() => onChange(userId)}
                        >
                            <AccountUserId userId={userId} />
                            <span className="haven_AccountMenuRow_end">
                                {userId === value && <CheckIcon width="20px" height="20px" aria-hidden />}
                            </span>
                        </MenuItem>
                    );
                })}
            </Menu>
        </div>
    );
}
