/*
 * Haven apps framework - multiple accounts: what a composer says when its account may not send. If
 * another of the user's accounts may, it's a link that opens the account button's menu
 * (SendAsButton) to choose it; Haven never switches by itself.
 */

import React, { type JSX, type ReactNode, type RefObject, useEffect } from "react";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { listAccounts } from "./accounts";
import { type SendAsMenuHandle, useSendersVersion } from "./SendAsButton";
import { findOtherSender, mayAccountSend, refreshJoinedRooms } from "./sendAs";

interface Props {
    room: Room;
    /** Whether an account that's in the room may send here. By default, whether it may send messages. */
    canSend?: (userId: string) => boolean;
    /** What another account can do here. */
    action?: string;
    /** The account button's. */
    menuRef: RefObject<SendAsMenuHandle | null>;
    /** What it says when no other account may either. */
    children: ReactNode;
}

/** One of the user's accounts that may send in a room, other than the one that does. */
export function useOtherSender(
    client: MatrixClient,
    room: Room,
    canSend: (userId: string) => boolean,
): string | undefined {
    useSendersVersion();
    useEffect(() => {
        for (const account of listAccounts()) {
            if (account.userId !== client.getUserId()) void refreshJoinedRooms(account);
        }
    }, [client, room]);
    return findOtherSender(client, room, canSend);
}

export function OtherAccountLink({
    room,
    canSend = (userId) => mayAccountSend(room, userId),
    action = "send in this room",
    menuRef,
    children,
}: Props): JSX.Element {
    const client = useMatrixClientContext();
    if (!useOtherSender(client, room, canSend)) return <>{children}</>;
    return (
        <button type="button" className="haven_OtherAccountLink" onClick={() => menuRef.current?.open()}>
            Another account can {action}
        </button>
    );
}
