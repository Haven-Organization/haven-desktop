/*
 * Haven apps framework - multiple accounts: on a room borrowed from another account (Secondary
 * Sync), that account's avatar, small, on the corner of the room's avatar in the room list.
 */

import React, { type JSX, type ReactNode, useSyncExternalStore } from "react";

import { listAccounts } from "./accounts";
import { getBorrowedRoomOwner, onBorrowedRoomsChanged } from "./borrowedRooms";
import { AccountAvatar } from "./AccountsMenuItem";

export function BorrowedRoomBadge({ roomId, children }: { roomId: string; children: ReactNode }): JSX.Element {
    const ownerId = useSyncExternalStore(onBorrowedRoomsChanged, () => getBorrowedRoomOwner(roomId)?.getUserId());
    const account = ownerId ? listAccounts().find((a) => a.userId === ownerId) : undefined;
    if (!ownerId) return <>{children}</>;
    return (
        <span className="haven_BorrowedRoomBadge" title={`From ${ownerId}`}>
            {children}
            <span className="haven_BorrowedRoomBadge_account">
                <AccountAvatar account={account ?? { userId: ownerId, dbPrefix: "" }} size="16px" />
            </span>
        </span>
    );
}
