/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { type JSX, useContext, useMemo } from "react";

import { type IBodyProps } from "../../../../element-web/apps/web/src/components/views/messages/IBodyProps";
import MessageEvent from "../../../../element-web/apps/web/src/components/views/messages/MessageEvent";
import { TextualBodyFactory } from "../../../../element-web/apps/web/src/components/views/messages/TextualBodyFactory";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { _t } from "../../../../element-web/apps/web/src/languageHandler";
import { type GalleryItem, getGalleryItems, getItemsOfMessages, isVisual } from "./galleryContent";
import { GalleryGrid } from "./GalleryGrid";
import { type MediaGroup, MediaGroupContext } from "./mediaGroups";

/** A gallery's audio and other files, each as it'd show in a message of its own. */
export function GalleryFiles({ items }: { items: GalleryItem[] }): JSX.Element {
    return (
        <>
            {items
                .filter((item) => !isVisual(item))
                .map((item) => (
                    // Not part of any group the message around it is in.
                    <MediaGroupContext.Provider key={item.key} value={null}>
                        <div className="haven_GalleryFile">
                            <MessageEvent mxEvent={item.event} />
                        </div>
                    </MediaGroupContext.Provider>
                ))}
        </>
    );
}

/** A gallery message in the timeline: its pictures and videos, its other files, then its caption. */
export function GalleryBody(props: IBodyProps): JSX.Element {
    const items = getGalleryItems(props.mxEvent);
    const caption = props.mxEvent.getContent().body;
    return (
        <div className="mx_EventTile_content haven_GalleryBody">
            <GalleryGrid items={items.filter(isVisual)} permalinkCreator={props.permalinkCreator} />
            <GalleryFiles items={items} />
            {typeof caption === "string" && caption.trim() && <TextualBodyFactory {...props} ref={undefined} />}
        </div>
    );
}

/** A gallery in the preview of the message being replied to: its caption, or how many files it has. */
export function GalleryReplyBody(props: IBodyProps): JSX.Element {
    const caption = props.mxEvent.getContent().body;
    if (typeof caption === "string" && caption.trim()) return <TextualBodyFactory {...props} />;
    return (
        <span className="mx_EventTile_content">
            {_t("timeline|m.gallery|files", { count: getGalleryItems(props.mxEvent).length })}
        </span>
    );
}

/** A double chevron pointing up, at the messages above it. */
function DoubleChevronUpIcon(): JSX.Element {
    return (
        <svg className="haven_MediaGroupToggle_icon" viewBox="0 0 24 24" aria-hidden="true">
            <path
                d="M7 18l5-5 5 5M7 11l5-5 5 5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

/**
 * The link that switches between a group and its separate messages. `pointsUp` marks one under the
 * separate messages, which it gathers back into a gallery.
 */
export function MediaGroupToggle({
    label,
    onClick,
    pointsUp,
}: {
    label: string;
    onClick: () => void;
    pointsUp?: boolean;
}): JSX.Element {
    return (
        <AccessibleButton
            kind="link_inline"
            className="haven_MediaGroupToggle"
            onClick={(ev) => {
                ev.stopPropagation();
                onClick();
            }}
        >
            {pointsUp && <DoubleChevronUpIcon />}
            {label}
        </AccessibleButton>
    );
}

/** Messages in a row that are each only a picture or video, shown as a gallery. */
export function MediaGroupGrid({
    group,
    expandLabel,
    ...props
}: {
    group: MediaGroup;
    /** The link under it to the separate messages. Left out where that's elsewhere. */
    expandLabel?: string;
} & Omit<React.ComponentProps<typeof GalleryGrid>, "items" | "separateMessages">): JSX.Element {
    const ids = group.events.map((event) => event.getId()).join();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const items = useMemo(() => getItemsOfMessages(group.events), [ids]);
    return (
        <>
            <GalleryGrid {...props} items={items} separateMessages />
            {expandLabel && group.onExpand && <MediaGroupToggle label={expandLabel} onClick={group.onExpand} />}
        </>
    );
}

/** A group in the timeline. MediaGroupActionBar has what can be done with it. */
export function MediaGroupBody({ permalinkCreator }: IBodyProps): JSX.Element | null {
    const group = useContext(MediaGroupContext);
    if (!group) return null;
    return (
        <div className="mx_EventTile_content haven_GalleryBody">
            <MediaGroupGrid group={group} permalinkCreator={permalinkCreator} withMenus />
        </div>
    );
}
