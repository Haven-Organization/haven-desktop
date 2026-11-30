/*
 * Haven apps framework - the dropdown that shows where an app's data goes (the room a widget runs
 * in, or where a game's moves are kept), and changes it. On the app's page, and its settings page.
 */

import React, { type JSX } from "react";
import { type Room } from "matrix-js-sdk/src/matrix";
import ChevronDownIcon from "@vector-im/compound-design-tokens/assets/web/icons/chevron-down";
import UserProfileIcon from "@vector-im/compound-design-tokens/assets/web/icons/user-profile";
import BlockIcon from "@vector-im/compound-design-tokens/assets/web/icons/block";
import SearchIcon from "@vector-im/compound-design-tokens/assets/web/icons/search";
import RoomIcon from "@vector-im/compound-design-tokens/assets/web/icons/room";
import classNames from "classnames";

import {
    aboveLeftOf,
    ContextMenuTooltipButton,
    useContextMenu,
} from "../../../../element-web/apps/web/src/components/structures/ContextMenu";
import RoomAvatar from "../../../../element-web/apps/web/src/components/views/avatars/RoomAvatar";
import IconizedContextMenu, {
    IconizedContextMenuOption,
    IconizedContextMenuOptionList,
    IconizedContextMenuRadio,
} from "../../../../element-web/apps/web/src/components/views/context_menus/IconizedContextMenu";

export interface LocationOption {
    key: string;
    label: string;
    /** A room, the user's account, or nowhere: for the icon next to it. Null is a room the client doesn't have. */
    place: Room | null | "account" | "none";
    active?: boolean;
    onSelect: () => void;
}

function PlaceIcon({ place }: { place: LocationOption["place"] }): JSX.Element {
    if (place === "account") return <UserProfileIcon className="haven_LocationMenu_icon" />;
    if (place === "none") return <BlockIcon className="haven_LocationMenu_icon" />;
    if (!place) return <RoomIcon className="haven_LocationMenu_icon" />;
    return <RoomAvatar room={place} size="20px" />;
}

interface Props {
    /** What's chosen here, such as "Room". */
    title: string;
    current: string;
    /** Places to choose between. */
    options: LocationOption[];
    /** Opens a list of rooms. */
    onChooseRoom: () => void;
    disabled?: boolean;
    className?: string;
}

export function LocationMenu({ title, current, options, onChooseRoom, disabled, className }: Props): JSX.Element {
    const [menuDisplayed, handle, openMenu, closeMenu] = useContextMenu<HTMLElement>();
    const choose = (action: () => void): (() => void) => {
        return () => {
            closeMenu();
            action();
        };
    };
    return (
        <>
            <ContextMenuTooltipButton
                ref={handle}
                className={classNames("haven_LocationMenu", className)}
                title={title}
                isExpanded={menuDisplayed}
                onClick={openMenu}
                disabled={disabled}
            >
                <span className="haven_LocationMenu_title">{title}:</span>
                <span className="haven_LocationMenu_current">{current}</span>
                <ChevronDownIcon width="16px" height="16px" />
            </ContextMenuTooltipButton>
            {menuDisplayed && handle.current && (
                <IconizedContextMenu
                    {...aboveLeftOf(handle.current.getBoundingClientRect())}
                    onFinished={closeMenu}
                    compact
                    className="haven_LocationMenu_menu"
                >
                    <IconizedContextMenuOptionList first>
                        {options.map(({ key, label, place, active, onSelect }) => (
                            <IconizedContextMenuRadio
                                key={key}
                                label={label}
                                icon={<PlaceIcon place={place} />}
                                active={!!active}
                                onClick={choose(onSelect)}
                            />
                        ))}
                    </IconizedContextMenuOptionList>
                    <IconizedContextMenuOptionList>
                        <IconizedContextMenuOption
                            label="Choose a room…"
                            icon={<SearchIcon className="haven_LocationMenu_icon" />}
                            onClick={choose(onChooseRoom)}
                        />
                    </IconizedContextMenuOptionList>
                </IconizedContextMenu>
            )}
        </>
    );
}
