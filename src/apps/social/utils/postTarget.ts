/*
 * Social Overlay - postTarget
 *
 * Who a new post goes out as, and to which room, for the composers with a "Post to" picker (the Post
 * and Quote post dialogs, and the Feed's). The account is chosen first, of any the user has: the
 * post then goes to that account's profile unless another of its rooms is picked.
 *
 * The primary's rooms are at hand. Another account's are listed from the server (otherRooms.ts), and
 * the room being posted to is synced for it with Secondary Sync, whose client then sends the post.
 */

import { useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { KnownMembership, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { listAccounts } from "../../framework/multiAccount/accounts";
import { getBorrowedRoomOwner } from "../../framework/multiAccount/borrowedRooms";
import { cachedAccountRooms, loadAccountRooms } from "../../framework/multiAccount/otherRooms";
import { getSecondaryClient, requestRoom, waitForSecondaryRoom } from "../../framework/multiAccount/secondarySync";
import { useSendersVersion } from "../../framework/multiAccount/SendAsButton";
import { canPostAs, getSender, holdSender } from "../../framework/multiAccount/sendAs";
import { canPostIn } from "./social-actions";
import { useProfileRoomLink } from "./useProfileRoomLink";

/** The rooms one of the user's accounts can post in: undefined while they load, null if they can't be. */
export function usePostableRooms(primary: MatrixClient, account: string): Room[] | null | undefined {
    const version = useSendersVersion();
    const isPrimary = account === primary.getUserId();
    const [loaded, setLoaded] = useState<{ account: string; rooms: Room[] | null }>();

    useEffect(() => {
        if (isPrimary) return;
        let cancelled = false;
        const stored = listAccounts().find((a) => a.userId === account);
        const load = stored ? loadAccountRooms(stored) : Promise.reject(new Error("No such account"));
        load.then(
            (rooms) => !cancelled && setLoaded({ account, rooms }),
            (e) => {
                logger.warn(`Couldn't list the rooms of ${account}`, e);
                if (!cancelled) setLoaded({ account, rooms: null });
            },
        );
        return () => {
            cancelled = true;
        };
    }, [account, isPrimary]);

    return useMemo(() => {
        const rooms = isPrimary
            ? // Not the rooms shown from another account, which this one isn't in.
              primary.getVisibleRooms().filter((room) => !getBorrowedRoomOwner(room.roomId))
            : loaded?.account === account
              ? loaded.rooms
              : cachedAccountRooms(account);
        return rooms && rooms.filter((room) => !room.isSpaceRoom() && canPostIn(room, account));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- version: which rooms are shown from other accounts
    }, [primary, account, isPrimary, loaded, version]);
}

interface Options {
    /** The account to start with. By default, the one that sends in `roomId`, or the primary. */
    account?: string;
    /** The room to start with, rather than the account's profile. */
    roomId?: string;
    /** Asked as the composer goes away: whether it's only for a moment, under another dialog. */
    isComingBack?: () => boolean;
}

export interface PostTarget {
    account: string;
    /** Chooses the account, and its profile to post to. */
    setAccount: (userId: string) => void;
    /** The room to post to, or "" when there's none yet. */
    roomId: string;
    /** The room picked, or "" for the account's profile. */
    pickedRoomId: string;
    setRoomId: (roomId: string) => void;
    /** The room to post to, to show which it is. */
    room: Room | null;
    isProfile: boolean;
    /** The client that posts as the account, once it has the room. */
    client: MatrixClient | undefined;
    /** The account may not post in the room. */
    blocked: boolean;
    /** The room couldn't be synced for the account. */
    failed: boolean;
}

/** A dialog's hold on its room's sender (holdSender), while another dialog is open over it. */
let lingeringHold: (() => void) | undefined;

export function usePostTarget(primary: MatrixClient, options: Options = {}): PostTarget {
    const myUserId = primary.getUserId() ?? "";
    const [chosen, setChosen] = useState(
        () => options.account ?? (options.roomId ? getSender(primary, options.roomId) : myUserId),
    );
    // It may have been removed since.
    const account = canPostAs(primary, chosen) ? chosen : myUserId;
    const isPrimary = account === myUserId;
    const [pickedRoomId, setPickedRoomId] = useState(options.roomId ?? "");
    const [attempt, retry] = useReducer((n: number) => n + 1, 0);
    const setRoomId = useCallback((roomId: string) => {
        setPickedRoomId(roomId);
        retry(); // Picking the same room again tries again to sync it.
    }, []);
    const setAccount = useCallback((userId: string) => {
        setChosen(userId);
        setPickedRoomId("");
    }, []);

    // Always the room the account's own profile names, with no guessing while that's loading.
    const profileRoomId = useProfileRoomLink(primary, account);
    const rooms = usePostableRooms(primary, account);
    const profileRoom = profileRoomId ? rooms?.find((room) => room.roomId === profileRoomId) : undefined;
    const roomId = pickedRoomId || profileRoom?.roomId || "";

    const [, syncedChanged] = useReducer((n: number) => n + 1, 0);
    const [failedRoom, setFailedRoom] = useState("");
    useEffect(() => {
        if (isPrimary || !roomId) return;
        let cancelled = false;
        setFailedRoom("");
        requestRoom(account, roomId);
        void waitForSecondaryRoom(account, roomId).then((client) => {
            if (cancelled) return;
            if (client) syncedChanged();
            else setFailedRoom(roomId);
        });
        return () => {
            cancelled = true;
        };
    }, [account, isPrimary, roomId, attempt]);

    const secondary = isPrimary ? undefined : getSecondaryClient(account);
    const synced = secondary?.getRoom(roomId)?.getMyMembership() === KnownMembership.Join;
    const client = isPrimary ? primary : synced ? secondary : undefined;
    const room = (roomId && (client?.getRoom(roomId) ?? rooms?.find((r) => r.roomId === roomId))) || null;

    // What the composer's buttons send by themselves (a voice message, poll, sticker or location)
    // goes out as the account too, including from the dialogs they open over this one.
    const { isComingBack } = options;
    useEffect(() => {
        lingeringHold?.();
        lingeringHold = undefined;
        if (!roomId) return;
        const release = holdSender(roomId, account);
        return () => {
            if (isComingBack?.()) lingeringHold = release;
            else release();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- isComingBack is only asked on the way out
    }, [roomId, account]);

    return {
        account,
        setAccount,
        roomId,
        pickedRoomId,
        setRoomId,
        room,
        isProfile: !!roomId && roomId === profileRoomId,
        client,
        blocked: !!room && !canPostIn(room, account),
        failed: !client && !!roomId && failedRoom === roomId,
    };
}
