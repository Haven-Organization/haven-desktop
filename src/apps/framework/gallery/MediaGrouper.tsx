/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { type ReactNode } from "react";
import { type MatrixEvent } from "matrix-js-sdk/src/matrix";

import type MessagePanel from "../../../../element-web/apps/web/src/components/structures/MessagePanel";
import { type WrappedEvent } from "../../../../element-web/apps/web/src/components/structures/MessagePanel";
import { BaseGrouper } from "../../../../element-web/apps/web/src/components/structures/grouper/BaseGrouper";
import { TimelineRenderingType } from "../../../../element-web/apps/web/src/contexts/RoomContext";
import { _t } from "../../../../element-web/apps/web/src/languageHandler";
import { MediaGroupToggle } from "./GalleryBody";
import { canGroupMedia, isGroupableMedia, isMediaGroupExpanded, setMediaGroupExpanded } from "./mediaGroups";

/** The last message a link led to that's in a group. */
let lastHighlighted: string | undefined;

/** Shows pictures and videos sent one after another as a gallery (see mediaGroups.ts). */
export class MediaGrouper extends BaseGrouper {
    public static canStartGroup = (panel: MessagePanel, { event, shouldShow }: WrappedEvent): boolean => {
        const type = panel.context.timelineRenderingType;
        if (type !== TimelineRenderingType.Room && type !== TimelineRenderingType.Thread) return false;
        // The Haven.groupMedia setting (Preferences > Media).
        if (!panel.state.groupMedia) return false;
        return !!shouldShow && isGroupableMedia(event, { inThread: type === TimelineRenderingType.Thread });
    };

    /** The message that ended the group. */
    private after: WrappedEvent | null = null;

    public constructor(...args: ConstructorParameters<typeof BaseGrouper>) {
        super(...args);
        this.events = [this.firstEventAndShouldShow];
        this.readMarker = this.panel.readMarkerAfter(this.events[0].event);
    }

    public shouldGroup(wrappedEvent: WrappedEvent): boolean {
        // Hidden ones, such as reactions, don't come between them.
        if (!wrappedEvent.shouldShow) return true;
        const last = this.events[this.events.length - 1].event;
        const inThread = this.panel.context.timelineRenderingType === TimelineRenderingType.Thread;
        const joins =
            canGroupMedia(last, wrappedEvent.event, { inThread }) &&
            this.panel.isContinuationOf(last, wrappedEvent.event);
        if (!joins) this.after = wrappedEvent;
        return joins;
    }

    public add(wrappedEvent: WrappedEvent): void {
        const { event, shouldShow } = wrappedEvent;
        this.readMarker = this.readMarker || this.panel.readMarkerAfter(event);
        if (shouldShow) this.events.push(wrappedEvent);
    }

    public getTiles(): ReactNode[] {
        const { panel, events } = this;
        const mxEvents = events.map(({ event }) => event);
        const setExpanded = (isExpanded: boolean): void => {
            setMediaGroupExpanded(mxEvents, isExpanded);
            panel.forceUpdate(panel.onHeightChanged);
        };
        const highlighted = panel.props.highlightedEventId;
        if (highlighted && highlighted !== lastHighlighted) {
            // A link to one of them shows that one, until the user groups them again.
            const index = mxEvents.findIndex((event) => event.getId() === highlighted);
            if (index >= 0) lastHighlighted = highlighted;
            if (index > 0) setMediaGroupExpanded(mxEvents, true);
        }
        const isExpanded = isMediaGroupExpanded(mxEvents);

        const ret: ReactNode[] = [];
        if (events.length > 1 && !isExpanded) {
            ret.push(
                ...panel.getTilesForEvent(
                    this.prevEvent,
                    { ...events[0], lastSuccessfulWeSent: events.some((e) => e.lastSuccessfulWeSent) },
                    mxEvents.includes(this.lastShownEvent!),
                    false,
                    this.after,
                    this.after?.event ?? null,
                    { events: mxEvents, onExpand: () => setExpanded(true) },
                ),
            );
        } else {
            events.forEach((wrappedEvent, i) => {
                const next = events[i + 1] ?? this.after;
                ret.push(
                    ...panel.getTilesForEvent(
                        i ? events[i - 1].event : this.prevEvent,
                        wrappedEvent,
                        wrappedEvent.event === this.lastShownEvent,
                        false,
                        next,
                        next?.event ?? null,
                    ),
                );
            });
            if (events.length > 1) {
                ret.push(
                    <li key={`media-group-${events[0].event.getId()}`} className="haven_MediaGroup_collapse">
                        <MediaGroupToggle
                            label={_t("timeline|m.gallery|collapse")}
                            pointsUp
                            onClick={() => setExpanded(false)}
                        />
                    </li>,
                );
            }
        }
        if (this.readMarker) ret.push(this.readMarker);
        return ret;
    }

    public getNewPrevEvent(): MatrixEvent {
        return this.events[this.events.length - 1].event;
    }
}
