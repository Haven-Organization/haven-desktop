/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import {
    type PropsWithChildren,
    type JSX,
    type ReactNode,
    cloneElement,
    isValidElement,
    useRef,
    useState,
} from "react";
import React from "react";
import {
    FloatingArrow,
    FloatingPortal,
    arrow,
    autoUpdate,
    flip,
    offset,
    safePolygon,
    shift,
    useDismiss,
    useFloating,
    useFocus,
    useHover,
    useInteractions,
    useMergeRefs,
} from "@floating-ui/react";

import { type ViewModel, useViewModel } from "../../../../../core/viewmodel";
import styles from "./ReactionsRowButtonTooltip.module.css";

/**
 * Snapshot interface for the ReactionsRowButtonTooltip view.
 */
export interface ReactionsRowButtonTooltipViewSnapshot {
    /**
     * The formatted list of sender names who reacted.
     */
    formattedSenders?: string;
    /**
     * Haven: the same list with formatted names (custom emoji and all) for the senders that have
     * one, shown in place of `formattedSenders` when set.
     */
    formattedSendersNode?: ReactNode;
    /**
     * Haven: identifies `formattedSendersNode`'s content, so a view model can tell when it changed.
     */
    formattedSendersKey?: string;
    /**
     * The caption to display (e.g., the shortcode of the reaction).
     */
    caption?: string;
    /**
     * Whether the tooltip should be forced open.
     */
    tooltipOpen?: boolean;
    /**
     * The reaction key itself (a unicode emoji, or a custom `mxc://` reaction). Shown large only
     * when `hasEmojiIcon` is true - otherwise it's a freeform-text reaction, already reflected in
     * `caption` instead, and no icon is rendered for it at all.
     */
    content?: string;
    /**
     * Whether `content` (or `imageSrc`) is a real emoji/pack image worth rendering as a big icon.
     * False for a freeform-text reaction (e.g. "LOST"), which has no sensible icon-sized rendering.
     */
    hasEmojiIcon?: boolean;
    /**
     * A custom reaction image to show instead of `content`, when the reaction is a pack emoji.
     */
    imageSrc?: string;
    imageAlt?: string;
    /**
     * Called when the popover is clicked - opens ReactionsDialog with this reaction pre-selected.
     */
    onOpenDialog?: () => void;
    /**
     * Haven: only set when `imageSrc` is a real custom-emoji image. Clicking the image itself opens
     * it full-size instead of falling through to `onOpenDialog` - the image is the more specific,
     * more useful target to click directly on, and ReactionsDialog's own header already offers the
     * exact same "view image" affordance for anyone who lands there some other way (right-click,
     * keyboard-activating the popover elsewhere).
     */
    onOpenImage?: () => void;
}

export type ReactionsRowButtonTooltipViewModel = ViewModel<ReactionsRowButtonTooltipViewSnapshot>;

interface ReactionsRowButtonTooltipViewProps {
    /**
     * The view model for the reactions row button tooltip.
     */
    vm: ReactionsRowButtonTooltipViewModel;
    /**
     * The children to wrap with the tooltip.
     */
    children?: PropsWithChildren["children"];
}

/**
 * A rich hover popover listing who reacted with a given emoji, styled like a Compound tooltip but
 * built from raw floating-ui primitives rather than Compound's own `<Tooltip>`. That component is
 * a strict ARIA `role="tooltip"` and explicitly can't host interactive content - this one has to,
 * since clicking anywhere on it opens ReactionsDialog with this reaction selected, which also
 * means it has to stay open while the pointer travels from the trigger onto the popover itself
 * (handled below via floating-ui's `safePolygon`), not just while hovering the trigger.
 */
export function ReactionsRowButtonTooltipView({
    vm,
    children,
}: Readonly<ReactionsRowButtonTooltipViewProps>): JSX.Element {
    const {
        formattedSenders,
        formattedSendersNode,
        caption,
        tooltipOpen,
        content,
        hasEmojiIcon,
        imageSrc,
        imageAlt,
        onOpenDialog,
        onOpenImage,
    } = useViewModel(vm);
    const arrowRef = useRef(null);

    const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
    const open = tooltipOpen ?? uncontrolledOpen;

    const { refs, floatingStyles, context } = useFloating({
        open,
        onOpenChange: setUncontrolledOpen,
        placement: "top",
        whileElementsMounted: autoUpdate,
        middleware: [offset(8), flip({ padding: 5 }), shift({ padding: 5 }), arrow({ element: arrowRef })],
    });

    const hover = useHover(context, { move: false, handleClose: safePolygon() });
    const focus = useFocus(context);
    const dismiss = useDismiss(context);
    const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss]);

    const childRef = isValidElement(children) ? (children as { ref?: React.Ref<Element> }).ref : undefined;
    const referenceRef = useMergeRefs([refs.setReference, childRef ?? null]);

    if (!formattedSenders || !isValidElement(children)) {
        return <>{children}</>;
    }

    const trigger = cloneElement(
        children,
        getReferenceProps({ ...(typeof children.props === "object" ? children.props : {}), ref: referenceRef }),
    );

    const handleOpenDialog = (): void => {
        setUncontrolledOpen(false);
        onOpenDialog?.();
    };

    // Haven: same "close before acting" as handleOpenDialog above - without this, the popover was
    // left open behind the image lightbox (only dismissed later by the pointer physically leaving
    // it), which also meant it could still be clicked afterwards to *also* open ReactionsDialog on
    // top of the lightbox that was already open.
    const handleOpenImage = (): void => {
        setUncontrolledOpen(false);
        onOpenImage?.();
    };

    return (
        <>
            {trigger}
            {context.open && (
                // Haven: into the page of the window the reaction is in, which isn't the main
                // window's for an app popped out into its own window.
                <FloatingPortal root={context.elements.domReference?.ownerDocument.body}>
                    <div
                        ref={refs.setFloating}
                        style={floatingStyles}
                        role="button"
                        tabIndex={0}
                        className={styles.popover}
                        {...getFloatingProps({
                            // Haven: passed as userProps rather than spread after getFloatingProps()
                            // - useInteractions() merges handlers passed this way with its own
                            // (e.g. useDismiss's own Escape-key onKeyDown) instead of one silently
                            // clobbering the other, which a later plain spread would do.
                            onClick: handleOpenDialog,
                            onKeyDown: (ev): void => {
                                if (ev.key === "Enter" || ev.key === " ") {
                                    ev.preventDefault();
                                    handleOpenDialog();
                                }
                            },
                        })}
                    >
                        <FloatingArrow
                            ref={arrowRef}
                            context={context}
                            width={12}
                            height={6}
                            className={styles.arrow}
                        />
                        {hasEmojiIcon && (
                            <div className={styles.icon}>
                                {imageSrc ? (
                                    <img
                                        src={imageSrc}
                                        alt={imageAlt}
                                        className={styles.iconImage}
                                        // Haven: stopPropagation so this doesn't also fall through to
                                        // the popover's own onClick (handleOpenDialog, on the
                                        // ancestor role="button" div) - see onOpenImage's own doc on
                                        // why the image gets its own, more specific click target.
                                        {...(onOpenImage
                                            ? {
                                                  role: "button" as const,
                                                  tabIndex: 0,
                                                  onClick: (ev: React.MouseEvent): void => {
                                                      ev.stopPropagation();
                                                      handleOpenImage();
                                                  },
                                                  onKeyDown: (ev: React.KeyboardEvent): void => {
                                                      if (ev.key === "Enter" || ev.key === " ") {
                                                          ev.preventDefault();
                                                          ev.stopPropagation();
                                                          handleOpenImage();
                                                      }
                                                  },
                                              }
                                            : {})}
                                    />
                                ) : (
                                    content
                                )}
                            </div>
                        )}
                        <div className={styles.body}>
                            <div className={styles.senders}>{formattedSendersNode ?? formattedSenders}</div>
                            {caption && <div className={styles.caption}>{caption}</div>}
                        </div>
                    </div>
                </FloatingPortal>
            )}
        </>
    );
}
