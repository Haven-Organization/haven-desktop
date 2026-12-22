/*
 * Social Overlay — RoomPickerButton
 *
 * Replaces the old <select>-style room-picker dropdown with a button (room avatar + name, plus a
 * trailing chevron — the same "click to open a picker" convention used elsewhere, e.g. stock
 * dropdowns) that opens RoomPickerModal on click — a fork of Element's own ForwardDialog room list.
 */

import React, { type JSX, useCallback } from "react";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";
import { ChevronDownIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import Modal from "../../../../element-web/apps/web/src/Modal";
import RoomAvatar from "../../../../element-web/apps/web/src/components/views/avatars/RoomAvatar";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { RoomPickerModal } from "./RoomPickerModal";

interface Props {
    client: MatrixClient;
    /** The account whose rooms to pick from. */
    account: string;
    /** The room picked, if any. */
    room: Room | null;
    /** It's the account's profile room: the primary's is shown as "Your Profile", not by its name. */
    isProfile: boolean;
    onChange: (roomId: string) => void;
}

export function RoomPickerButton({ client, account, room, isProfile, onChange }: Props): JSX.Element {
    const isYourProfile = isProfile && account === client.getUserId();
    const label = room ? (isYourProfile ? "Your Profile" : room.name) : "Select a room…";

    const openPicker = useCallback(() => {
        const { finished } = Modal.createDialog(RoomPickerModal, { client, account }, "social_RoomPickerModal_wrapper");
        finished.then(([roomId]: [string?]) => {
            // Dismissing the error shown if the picker fails to open gives the click instead.
            if (typeof roomId === "string" && roomId) onChange(roomId);
        });
    }, [client, account, onChange]);

    return (
        <AccessibleButton className="social_RoomPickerButton" onClick={openPicker}>
            {room && <RoomAvatar room={room} size="22px" />}
            <span className="social_RoomPickerButton_label">{label}</span>
            <ChevronDownIcon className="social_RoomPickerButton_chevron" width="16px" height="16px" />
        </AccessibleButton>
    );
}
