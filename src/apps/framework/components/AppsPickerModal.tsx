/*
 * Haven apps framework — AppsPickerModal
 *
 * The popup opened by clicking the Apps button (see AppsButton). Shows every registered app in a
 * grid under a search box: 3x3 at its smallest, with more columns and rows as the user drags its
 * corner out (it keeps its proportions, and its size is remembered on the device). Anchored near the triggering button — same ContextMenu/toRightOf mechanism already
 * used for AppContextMenu, rather than a centered BaseDialog, since this is meant to feel like
 * opening a menu next to the button, not a full modal dialog.
 */

import React, { type JSX, useCallback, useRef, useState } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { Tooltip } from "@vector-im/compound-web";
import SearchIcon from "@vector-im/compound-design-tokens/assets/web/icons/search";

import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import ContextMenu, {
    type IProps as IContextMenuProps,
    ChevronFace,
    useContextMenu,
    toRightOf,
} from "../../../../element-web/apps/web/src/components/structures/ContextMenu";
import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { SettingLevel } from "../../../../element-web/apps/web/src/settings/SettingLevel";
import { getLaunchableApps, shownPinnedIds } from "../registry";
import { useAppPreferences } from "../appPreferences";
import { usePinnedAppIds } from "../pinnedApps";
import { useWidgetAppEntries } from "../widgetApps/widgetApps";
import { useGameAppEntries } from "../gameApps/gameApps";
import { AppContextMenu } from "./AppContextMenu";
import { type HavenApp } from "../types";

/** The content's smallest size: the search box over a grid of 3x3 tiles (see apps-framework.scss). */
export const MIN_WIDTH = 244;
export const MIN_HEIGHT = 316;
const RATIO = MIN_HEIGHT / MIN_WIDTH;
/** The menu's padding and border, on both sides. */
const MENU_EDGES = 26;
/** How close to the window's edge it may get, the same as ContextMenu keeps it. */
const WINDOW_MARGIN = 10;

/** A width that fits the window, for a menu whose top left corner is there. */
export function fitWidth(width: number, left: number, top: number): number {
    const across = window.innerWidth - left - WINDOW_MARGIN - MENU_EDGES;
    const down = window.innerHeight - top - WINDOW_MARGIN - MENU_EDGES;
    return Math.round(Math.max(MIN_WIDTH, Math.min(width, across, down / RATIO)));
}

/** The width after dragging the corner that far: where the pointer is along the diagonal. */
export function draggedWidth(from: number, dx: number, dy: number): number {
    return from + (dx + dy * RATIO) / (1 + RATIO * RATIO);
}

interface TileProps {
    app: HavenApp;
    client: MatrixClient;
    pinned: boolean;
    onLaunched: () => void;
}

function AppTile({ app, client, pinned, onLaunched }: TileProps): JSX.Element {
    const Icon = app.Icon;
    const [menuDisplayed, handle, openMenu, closeMenu] = useContextMenu<HTMLButtonElement>();

    const handleClick = useCallback(() => {
        defaultDispatcher.dispatch({ action: app.homeAction }, true);
        onLaunched();
    }, [app, onLaunched]);

    return (
        <div className="haven_AppsPickerModal_tileWrapper">
            {/* The full name: under the icon, a long one is cut short. */}
            <Tooltip label={app.name} placement="bottom">
                <button
                    ref={handle}
                    className="haven_AppsPickerModal_tile"
                    onClick={handleClick}
                    onContextMenu={openMenu}
                    aria-label={app.name}
                >
                    <div className="haven_AppsPickerModal_tileIcon" aria-hidden="true">
                        {app.image ? <img src={app.image} alt="" /> : <Icon />}
                    </div>
                    <span className="haven_AppsPickerModal_tileLabel">{app.name}</span>
                </button>
            </Tooltip>
            {menuDisplayed && handle.current && (
                <AppContextMenu
                    {...toRightOf(handle.current.getBoundingClientRect())}
                    app={app}
                    client={client}
                    pinned={pinned}
                    onFinished={closeMenu}
                />
            )}
        </div>
    );
}

interface Props extends IContextMenuProps {
    client: MatrixClient;
}

export function AppsPickerModal({ client, onFinished, ...props }: Props): JSX.Element {
    const pinnedIds = shownPinnedIds(usePinnedAppIds(client));
    useWidgetAppEntries(client); // re-render when the user's widget apps change
    useGameAppEntries(client); // and their game apps
    useAppPreferences(client); // and when the user hides apps or turns them off

    const [query, setQuery] = useState("");
    const wanted = query.trim().toLowerCase();
    const apps = getLaunchableApps().filter((app) => app.name.toLowerCase().includes(wanted));

    // ContextMenu moves it up when it would go past the bottom, so it may be as tall as the window.
    const [width, setWidth] = useState(() =>
        fitWidth(SettingsStore.getValue("Haven.appsMenuWidth"), props.left ?? 0, WINDOW_MARGIN),
    );
    const content = useRef<HTMLDivElement>(null);
    const drag = useRef<{ x: number; y: number; width: number; left: number; top: number } | null>(null);

    const onSearchKeyDown = (ev: React.KeyboardEvent): void => {
        if (ev.key !== "Enter" || ev.nativeEvent.isComposing || !wanted || !apps.length) return;
        ev.preventDefault();
        defaultDispatcher.dispatch({ action: apps[0].homeAction }, true);
        onFinished();
    };

    const onResizeStart = (ev: React.PointerEvent): void => {
        if (ev.button !== 0 || !content.current) return;
        ev.preventDefault();
        ev.currentTarget.setPointerCapture(ev.pointerId);
        const { left, top } = content.current.parentElement!.getBoundingClientRect();
        drag.current = { x: ev.clientX, y: ev.clientY, width, left, top };
    };
    const onResizeMove = (ev: React.PointerEvent): void => {
        const from = drag.current;
        if (!from) return;
        setWidth(fitWidth(draggedWidth(from.width, ev.clientX - from.x, ev.clientY - from.y), from.left, from.top));
    };
    const onResizeEnd = (): void => {
        if (!drag.current) return;
        drag.current = null;
        void SettingsStore.setValue("Haven.appsMenuWidth", null, SettingLevel.DEVICE, width);
    };

    return (
        <ContextMenu
            {...props}
            onFinished={onFinished}
            menuClassName="haven_AppsPickerModal"
            chevronFace={ChevronFace.None}
            // Not a menu to ContextMenu: the arrow keys and Tab are for the search box and the apps.
            managed={false}
            role="dialog"
            aria-label="Apps"
        >
            <div
                ref={content}
                className="haven_AppsPickerModal_content"
                style={{ width, height: Math.round(width * RATIO) }}
            >
                <div className="haven_AppsPickerModal_search mx_no_textinput">
                    <SearchIcon width="20px" height="20px" aria-hidden="true" />
                    <input
                        type="text"
                        // ContextMenu focuses the first element with one.
                        tabIndex={0}
                        placeholder="Search"
                        aria-label="Search apps"
                        autoComplete="off"
                        value={query}
                        onChange={(ev) => setQuery(ev.target.value)}
                        onKeyDown={onSearchKeyDown}
                    />
                </div>
                {apps.length > 0 ? (
                    <div className="haven_AppsPickerModal_grid">
                        {apps.map((app) => (
                            <AppTile
                                key={app.id}
                                app={app}
                                client={client}
                                pinned={pinnedIds.includes(app.id)}
                                onLaunched={onFinished}
                            />
                        ))}
                    </div>
                ) : (
                    <div className="haven_AppsPickerModal_empty" role="status">
                        No apps found
                    </div>
                )}
            </div>
            <div
                className="haven_AppsPickerModal_resize"
                title="Drag to resize"
                onPointerDown={onResizeStart}
                onPointerMove={onResizeMove}
                onPointerUp={onResizeEnd}
                onPointerCancel={onResizeEnd}
            />
        </ContextMenu>
    );
}
