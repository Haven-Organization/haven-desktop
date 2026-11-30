/*
 * Haven apps framework - picking a room for an app, from those it can use.
 */

import React, { type JSX, useState } from "react";
import { type Room } from "matrix-js-sdk/src/matrix";

import Modal from "../../../../element-web/apps/web/src/Modal";
import BaseDialog from "../../../../element-web/apps/web/src/components/views/dialogs/BaseDialog";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import RoomAvatar from "../../../../element-web/apps/web/src/components/views/avatars/RoomAvatar";
import SearchBox from "../../../../element-web/apps/web/src/components/structures/SearchBox";
import { RoomContextDetails } from "../../../../element-web/apps/web/src/components/views/rooms/RoomContextDetails";

/** Rooms listed at once: past this, searching is quicker than scrolling. */
const MAX_SHOWN = 100;

interface Props {
    title: string;
    description: string;
    rooms: Room[];
    onFinished(this: void, room?: Room): void;
}

function RoomPickerDialog({ title, description, rooms, onFinished }: Props): JSX.Element {
    const [query, setQuery] = useState("");
    const wanted = query.trim().toLowerCase();
    const found = wanted
        ? rooms.filter((room) =>
              [room.name, room.getCanonicalAlias(), ...room.getAltAliases()].some((name) =>
                  name?.toLowerCase().includes(wanted),
              ),
          )
        : rooms;
    return (
        <BaseDialog
            title={title}
            onFinished={() => onFinished()}
            className="haven_RoomPickerDialog"
            fixedWidth
            hasCancel
        >
            <p className="haven_RoomPickerDialog_description">{description}</p>
            <SearchBox
                className="mx_textinput_icon mx_textinput_search"
                placeholder="Search rooms"
                onSearch={setQuery}
                autoFocus
            />
            <div className="haven_RoomPickerDialog_rooms" role="list">
                {found.slice(0, MAX_SHOWN).map((room) => (
                    <div key={room.roomId} role="listitem">
                        <AccessibleButton className="haven_RoomPickerDialog_room" onClick={() => onFinished(room)}>
                            <RoomAvatar room={room} size="32px" />
                            <span className="haven_RoomPickerDialog_name">{room.name}</span>
                            <RoomContextDetails
                                component="span"
                                className="haven_RoomPickerDialog_details"
                                room={room}
                            />
                        </AccessibleButton>
                    </div>
                ))}
                {!found.length && (
                    <p className="haven_RoomPickerDialog_none">
                        {wanted ? "No rooms match." : "You aren't in any room this can use."}
                    </p>
                )}
                {found.length > MAX_SHOWN && (
                    <p className="haven_RoomPickerDialog_none">Search to find the rest of your rooms.</p>
                )}
            </div>
        </BaseDialog>
    );
}

/** Asks the user for one of `rooms`, the latest active first. Undefined when they canceled. */
export async function pickRoom(title: string, description: string, rooms: Room[]): Promise<Room | undefined> {
    const sorted = [...rooms].sort((a, b) => b.getLastActiveTimestamp() - a.getLastActiveTimestamp());
    const { finished } = Modal.createDialog(RoomPickerDialog, { title, description, rooms: sorted });
    const [room] = await finished;
    return room;
}
