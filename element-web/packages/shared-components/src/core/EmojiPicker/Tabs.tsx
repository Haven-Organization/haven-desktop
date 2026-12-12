/*
 * Copyright 2026 Element Creations Ltd.
 * Copyright 2020 The Matrix.org Foundation C.I.C.
 * Copyright 2019 Tulir Asokan <tulir@maunium.net>
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { useCallback, useMemo, useRef } from "react";
import classNames from "classnames";
import SettingsIcon from "@vector-im/compound-design-tokens/assets/web/icons/settings";

import { _t } from "../i18n/i18n";
import { RovingAction, type RovingTabIndexProviderProps } from "../roving";
import { type CategoryKey, type Category, categoryName } from "./EmojiPicker";
import styles from "./EmojiPicker.module.css";

interface Props {
    /**
     * The categories to display in the tab bar.
     */
    categories: Category[];
    /**
     * The categories that are enabled and can be selected. Disabled categories will be rendered but not selectable.
     */
    enabledCategories: CategoryKey[];
    /**
     * The currently selected category.
     */
    selectedCategory: CategoryKey;
    /**
     * Called when a category tab is clicked.
     *
     * @param id - The id of the category that was clicked.
     */
    onAnchorClick: (id: CategoryKey) => void;
    /**
     * Id of the scrollable picker body that the tabs control (for aria-controls).
     */
    pickerBodyId: string;
    /**
     * Optional action resolver used to map keyboard events to
     * {@link RovingAction} values, e.g. to apply app-level custom keybindings.
     *
     * When omitted, a default mapping based on `KeyboardEvent.key` is used.
     */
    getAction?: RovingTabIndexProviderProps["getAction"];
    /**
     * Haven: when given, renders a trailing settings button below the category list (e.g. to open
     * pack/sticker settings) - restored after the upstream merge that introduced this component
     * dropped it. Omit to render no settings button at all.
     */
    onOpenSettings?: () => void;
    /**
     * Haven: renders a horizontal tab bar (underline indicator) instead of the vertical rail - see
     * EmojiPicker.tsx's own identical prop doc, which this is threaded straight through from.
     */
    stockLayout?: boolean;
}

const getDefaultAction = (ev: React.KeyboardEvent): RovingAction | undefined => {
    switch (ev.key) {
        case "ArrowLeft":
            return RovingAction.ArrowLeft;
        case "ArrowRight":
            return RovingAction.ArrowRight;
        case "Home":
            return RovingAction.Home;
        case "End":
            return RovingAction.End;
        default:
            return undefined;
    }
};

/** Haven: one button on the rail - a single category, or several that share a rail group. */
interface RailEntry {
    key: string;
    categories: Category[];
    name: string;
    icon: React.ReactNode;
}

/** Haven: collapses categories next to each other with the same rail group into one entry. */
function buildRailEntries(categories: Category[]): RailEntry[] {
    const entries: RailEntry[] = [];
    for (const category of categories) {
        const last = entries[entries.length - 1];
        const group = category.railGroup;
        if (group && last?.key === `group:${group.id}`) {
            last.categories.push(category);
            continue;
        }
        const ownIcon = category.iconUrl ? (
            <img src={category.iconUrl} alt="" className={styles.anchorIcon} />
        ) : (
            category.emoji
        );
        entries.push({
            key: group ? `group:${group.id}` : category.id,
            categories: [category],
            name: group ? group.name : categoryName(category),
            icon: group?.icon ? <span className={styles.anchorIcon}>{group.icon}</span> : ownIcon,
        });
    }
    return entries;
}

/**
 * The tab bar at the top of the emoji picker with a tab for each category.
 */
export const Tabs: React.FC<Props> = ({
    categories,
    enabledCategories,
    selectedCategory,
    onAnchorClick,
    pickerBodyId,
    getAction,
    onOpenSettings,
    stockLayout = false,
}) => {
    const entries = useMemo(() => buildRailEntries(categories), [categories]);

    /** The first category of an entry that can be scrolled to, if any. */
    const firstEnabled = useCallback(
        (entry: RailEntry): Category | undefined =>
            entry.categories.find((category) => enabledCategories.includes(category.id)),
        [enabledCategories],
    );

    const findNearestEnabled = useCallback(
        (index: number, delta: number): number | undefined => {
            index += entries.length;
            const all = [...entries, ...entries, ...entries];

            while (index < all.length && index >= 0) {
                if (firstEnabled(all[index])) return index % entries.length;
                index += delta > 0 ? 1 : -1;
            }
        },
        [entries, firstEnabled],
    );

    const changeCategoryAbsolute = useCallback(
        (index: number, delta = 1): void => {
            const entry = entries[findNearestEnabled(index, delta)!];
            const category = entry && firstEnabled(entry);
            if (category) {
                onAnchorClick(category.id);
                tabRefs.current[entry.key]?.current?.focus();
            }
        },
        [entries, findNearestEnabled, firstEnabled, onAnchorClick],
    );

    const selectedIndex = entries.findIndex((entry) => entry.categories.some((c) => c.id === selectedCategory));

    const changeCategoryRelative = useCallback(
        (delta: number): void => {
            // Move to the next/previous category using the selected as the current.
            changeCategoryAbsolute(selectedIndex + delta, delta);
        },
        [selectedIndex, changeCategoryAbsolute],
    );

    // Implements ARIA Tabs with Automatic Activation pattern
    // https://www.w3.org/TR/wai-aria-practices/examples/tabs/tabs-1/tabs.html
    const onKeyDown = useCallback(
        (ev: React.KeyboardEvent): void => {
            let handled = true;

            const action = getAction?.(ev) ?? getDefaultAction(ev);
            switch (action) {
                case RovingAction.ArrowLeft:
                    changeCategoryRelative(-1);
                    break;
                case RovingAction.ArrowRight:
                    changeCategoryRelative(1);
                    break;

                case RovingAction.Home:
                    changeCategoryAbsolute(0);
                    break;
                case RovingAction.End:
                    changeCategoryAbsolute(entries.length - 1, -1);
                    break;
                default:
                    handled = false;
            }

            if (handled) {
                ev.preventDefault();
                ev.stopPropagation();
            }
        },
        [getAction, changeCategoryRelative, changeCategoryAbsolute, entries.length],
    );

    // Haven: was gated on `!tabRefs.current.recent` - a one-time-population guard that assumed
    // "recent" is always among `categories`, which sticker mode's own category list never includes
    // (see EmojiPicker.tsx's own mode doc). Keyed on the actual rail entries instead, so this still
    // only (re-)populates when they genuinely changed, in either mode.
    const tabRefs = useRef({} as Record<string, React.RefObject<HTMLButtonElement | null>>);
    const entryKeys = entries.map((entry) => entry.key).join(",");
    const populatedKeyRef = useRef<string>("");
    if (populatedKeyRef.current !== entryKeys) {
        populatedKeyRef.current = entryKeys;
        tabRefs.current = {};
        for (const entry of entries) {
            // oxlint-disable-next-line react/immutability
            tabRefs.current[entry.key] = React.createRef<HTMLButtonElement>();
        }
    }

    return (
        <nav
            className={classNames(styles.header, { [styles.headerStock]: stockLayout })}
            role="tablist"
            aria-label={_t("emoji|categories")}
            onKeyDown={onKeyDown}
        >
            {entries.map((entry, index) => {
                const selected = index === selectedIndex;
                const target = firstEnabled(entry);
                const classes = classNames(styles.anchor, {
                    [styles.anchorStock]: stockLayout,
                    [styles.anchorSelected]: selected,
                });
                return (
                    <button
                        type="button"
                        disabled={!target}
                        key={entry.key}
                        ref={tabRefs.current[entry.key]}
                        className={classes}
                        onClick={() => target && onAnchorClick(target.id)}
                        title={entry.name}
                        role="tab"
                        tabIndex={selected ? 0 : -1} // roving
                        aria-selected={selected}
                        // Normally with tabs, this would be the ID of a tabpanel role but this isn't a real
                        // tab control, it controls a scroller and virtuoso doesn't render sections that are
                        // off screen so they may not be in the DOM anyway. We point it at the whole scrollable
                        // region instead.
                        aria-controls={pickerBodyId}
                    >
                        {entry.icon}
                    </button>
                );
            })}
            {onOpenSettings && (
                <button
                    type="button"
                    className={styles.anchor}
                    onClick={onOpenSettings}
                    title={_t("emoji_picker|open_settings")}
                    role="tab"
                    aria-selected={false}
                    tabIndex={-1}
                >
                    <SettingsIcon width="16px" height="16px" />
                </button>
            )}
        </nav>
    );
};
