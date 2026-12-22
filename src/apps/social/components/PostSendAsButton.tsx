/*
 * Social Overlay - PostSendAsButton
 *
 * The chat composer's account button (framework/multiAccount/SendAsButton) for Social's composers.
 * In a profile or group (and when replying), it's the room's: going by who may post (or reply) there
 * rather than who may chat, and remembered for the room. With a `target` (postTarget.ts), it picks
 * who the post goes out as from all of the user's accounts. Nothing is shown without the
 * Multi-Account lab and a second account.
 */

import React, { type JSX, type ReactNode, type RefObject } from "react";
import { type Room } from "matrix-js-sdk/src/matrix";

import { SendAsButton, type SendAsMenuHandle } from "../../framework/multiAccount/SendAsButton";
import { OtherAccountLink } from "../../framework/multiAccount/OtherAccountLink";
import { isProfileRoom } from "../utils/room-classifier";
import { canSendKind, cannotSendText, type PostKind } from "../utils/postSender";
import { type PostTarget } from "../utils/postTarget";

/**
 * React passes the menu's key presses up to the dialog this is in, though the menu is drawn outside
 * it: without this, Escape would close the dialog (and lose the post) with the menu.
 */
function MenuKeys({ children }: { children: ReactNode }): JSX.Element {
    const keepMenuKeys = (e: React.KeyboardEvent<HTMLDivElement>): void => {
        if (!e.currentTarget.contains(e.target as Node)) e.stopPropagation();
    };
    return (
        <div className="social_PostSendAsButton" onKeyDown={keepMenuKeys}>
            {children}
        </div>
    );
}

interface Props {
    room: Room;
    kind: PostKind;
    menuRef?: RefObject<SendAsMenuHandle | null>;
}

export function PostSendAsButton({ room, kind, menuRef }: Props): JSX.Element {
    return (
        <MenuKeys>
            <SendAsButton
                room={room}
                canSend={(userId) => canSendKind(room, userId, kind)}
                action={kind}
                menuRef={menuRef}
            />
        </MenuKeys>
    );
}

export function PostAccountButton({ target }: { target: PostTarget }): JSX.Element {
    return (
        <MenuKeys>
            <SendAsButton value={target.account} onChoose={target.setAccount} />
        </MenuKeys>
    );
}

/** "You can't post in this group.", or a link to choose an account that can. */
export function CannotPostNotice({ room, kind, menuRef }: Required<Props>): JSX.Element {
    return (
        <OtherAccountLink
            room={room}
            canSend={(userId) => canSendKind(room, userId, kind)}
            action={`${kind} in this ${isProfileRoom(room) ? "profile" : "group"}`}
            menuRef={menuRef}
        >
            {cannotSendText(room, kind)}
        </OtherAccountLink>
    );
}
