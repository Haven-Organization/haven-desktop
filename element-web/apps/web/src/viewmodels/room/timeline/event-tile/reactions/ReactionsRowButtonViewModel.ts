/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { EventType, type MatrixClient, type MatrixEvent, type Relations, RelationType } from "matrix-js-sdk/src/matrix";
import {
    BaseViewModel,
    type ReactionsRowButtonViewSnapshot,
    type ReactionsRowButtonViewModel as ReactionsRowButtonViewModelInterface,
} from "@element-hq/web-shared-components";

import { mediaFromMxc } from "../../../../../customisations/Media";
import { isEmojiOnly, unicodeToShortcode } from "../../../../../HtmlUtils";
import { _t } from "../../../../../languageHandler";
import { formatList } from "../../../../../utils/FormattingUtils";
import dis from "../../../../../dispatcher/dispatcher";
import Modal from "../../../../../Modal";
import ReactionsDialog from "../../../../../components/views/dialogs/ReactionsDialog";
import { ReactionsRowButtonTooltipViewModel } from "./ReactionsRowButtonTooltipViewModel";
import { REACTION_SHORTCODE_KEY, reactionShortcodeFields } from "./reactionShortcode";

export interface ReactionsRowButtonViewModelProps {
    /**
     * The Matrix client instance.
     */
    client: MatrixClient;
    /**
     * The event we're displaying reactions for.
     */
    mxEvent: MatrixEvent;
    /**
     * The reaction content / key / emoji.
     */
    content: string;
    /**
     * The count of votes for this key.
     */
    count: number;
    /**
     * The CSS class name.
     */
    className?: string;
    /**
     * A list of Matrix reaction events for this key.
     */
    reactionEvents: MatrixEvent[];
    /**
     * A possible Matrix event if the current user has voted for this type.
     */
    myReactionEvent?: MatrixEvent;
    /**
     * Whether to prevent quick-reactions by clicking on this reaction.
     */
    disabled?: boolean;
    /**
     * Whether to render custom image reactions.
     */
    customReactionImagesEnabled?: boolean;
    /**
     * Haven: the full Relations for `mxEvent` - needed to open ReactionsDialog (see
     * onContextMenu) with the rest of the event's reaction groups, not just this button's own.
     */
    reactions?: Relations | null;
    /**
     * Haven: a custom emoji's ":shortcode:" for a reaction no Matrix event names yet (one only a
     * post's bridge counted), sent along when clicking reacts with it.
     */
    shortcode?: string;
}

export class ReactionsRowButtonViewModel
    extends BaseViewModel<ReactionsRowButtonViewSnapshot, ReactionsRowButtonViewModelProps>
    implements ReactionsRowButtonViewModelInterface
{
    private readonly tooltipVm: ReactionsRowButtonTooltipViewModel;
    private hoveredOrFocused = false;
    private static readonly getAriaLabel = (snapshot: ReactionsRowButtonViewSnapshot): string | undefined =>
        (snapshot as ReactionsRowButtonViewSnapshot & { ariaLabel?: string }).ariaLabel;

    /**
     * Haven: the original image, as in the hover card, so an animated one always animates in the pill whatever the
     * autoplay setting. Upstream uses a 16px thumbnail that only animates while hovered or with autoplay on, and a
     * server can still serve that thumbnail without its animation; Haven's pills are also larger than 16px.
     */
    private static readonly getImageSrc = (
        props: ReactionsRowButtonViewModelProps,
        _hoveredOrFocused: boolean,
    ): string | undefined => {
        if (!props.customReactionImagesEnabled || !props.content.startsWith("mxc://")) return undefined;
        return mediaFromMxc(props.content).srcHttp ?? undefined;
    };

    private static readonly computeSnapshot = (
        props: ReactionsRowButtonViewModelProps,
        tooltipVm: ReactionsRowButtonTooltipViewModel,
        hoveredOrFocused: boolean,
    ): ReactionsRowButtonViewSnapshot => {
        const {
            client,
            mxEvent,
            content,
            count,
            className,
            reactionEvents,
            myReactionEvent,
            disabled,
            customReactionImagesEnabled,
        } = props;

        const room = client.getRoom(mxEvent.getRoomId());
        let ariaLabel: string | undefined;
        let customReactionName: string | undefined;

        if (room) {
            const senders: string[] = [];
            for (const reactionEvent of reactionEvents) {
                const member = room.getMember(reactionEvent.getSender()!);
                senders.push(member?.name || reactionEvent.getSender()!);
                // Haven: same fix as ReactionsRowButtonTooltipViewModel's own identical loop - keep
                // the first reactor's shortcode rather than letting a later reactor whose event
                // lacks the metadata clobber one already found.
                customReactionName ||=
                    (customReactionImagesEnabled && REACTION_SHORTCODE_KEY.findIn(reactionEvent.getContent())) ||
                    undefined;
            }

            const reactors = formatList(senders, 6);
            if (content) {
                ariaLabel = _t("timeline|reactions|label", {
                    reactors,
                    content: customReactionName || content,
                });
            } else {
                ariaLabel = reactors;
            }
        }

        const imageSrc = ReactionsRowButtonViewModel.getImageSrc(props, hoveredOrFocused);
        const imageAlt = imageSrc
            ? customReactionName || _t("timeline|reactions|custom_reaction_fallback_label")
            : undefined;

        // Haven: unicodeToShortcode alone missed skin-tone variants (👍🏻 and friends aren't in the
        // shortcode table), so they rendered at plain text size next to a full-size 👍 at the
        // Large pill size. isEmojiOnly catches those and any other emoji missing from that table.
        const isEmoji = !imageSrc && (!!unicodeToShortcode(content) || isEmojiOnly(content));

        const snapshot = {
            content,
            count,
            className,
            ariaLabel,
            isSelected: !!myReactionEvent,
            isDisabled: !!disabled,
            imageSrc,
            imageAlt,
            isEmoji,
            tooltipVm,
        };

        return snapshot;
    };

    public constructor(props: ReactionsRowButtonViewModelProps) {
        // Haven: `this` isn't available until super() runs below, but tooltipVm has to be built
        // (with its onOpenDialog callback already wired) before that call - this indirection lets
        // the callback close over `this.onContextMenu` without referencing `this` early. It's only
        // ever invoked later, on a real click, by which point construction has long finished.
        const dialogOpener = { open: (): void => {} };
        const tooltipVm = new ReactionsRowButtonTooltipViewModel({
            client: props.client,
            mxEvent: props.mxEvent,
            content: props.content,
            reactionEvents: props.reactionEvents,
            customReactionImagesEnabled: props.customReactionImagesEnabled,
            onOpenDialog: () => dialogOpener.open(),
        });
        super(props, ReactionsRowButtonViewModel.computeSnapshot(props, tooltipVm, false));
        this.tooltipVm = tooltipVm;
        this.disposables.track(tooltipVm);
        dialogOpener.open = (): void => this.onContextMenu();
    }

    private setSnapshot(nextSnapshot: ReactionsRowButtonViewSnapshot): void {
        const currentSnapshot = this.snapshot.current;

        if (
            nextSnapshot.content === currentSnapshot.content &&
            nextSnapshot.count === currentSnapshot.count &&
            ReactionsRowButtonViewModel.getAriaLabel(nextSnapshot) ===
                ReactionsRowButtonViewModel.getAriaLabel(currentSnapshot) &&
            nextSnapshot.isSelected === currentSnapshot.isSelected &&
            nextSnapshot.isDisabled === currentSnapshot.isDisabled &&
            nextSnapshot.imageSrc === currentSnapshot.imageSrc &&
            nextSnapshot.imageAlt === currentSnapshot.imageAlt &&
            nextSnapshot.isEmoji === currentSnapshot.isEmoji
        ) {
            return;
        }

        this.snapshot.set(nextSnapshot);
    }

    public setReactionData(
        content: string,
        reactionEvents: MatrixEvent[],
        customReactionImagesEnabled?: boolean,
    ): void {
        this.props = { ...this.props, content, reactionEvents, customReactionImagesEnabled };

        this.tooltipVm.setProps({ content, reactionEvents, customReactionImagesEnabled });
        this.setSnapshot(
            ReactionsRowButtonViewModel.computeSnapshot(this.props, this.tooltipVm, this.hoveredOrFocused),
        );
    }

    public setCount(count: number): void {
        this.props = { ...this.props, count };
        this.snapshot.merge({ count });
    }

    public setMyReactionEvent(myReactionEvent?: MatrixEvent): void {
        this.props = { ...this.props, myReactionEvent };
        this.snapshot.merge({ isSelected: !!myReactionEvent });
    }

    public setDisabled(disabled?: boolean): void {
        this.props = { ...this.props, disabled };
        this.snapshot.merge({ isDisabled: !!disabled });
    }

    public setShortcode(shortcode?: string): void {
        this.props = { ...this.props, shortcode };
    }

    public setReactions(reactions?: Relations | null): void {
        this.props = { ...this.props, reactions };
    }

    /** Haven: right-clicking a reaction pill opens the same modal as the "..." menu's own
     *  "Reactions" option, pre-selected to this button's own reaction group - see
     *  ReactionsDialog.tsx's own doc. No-op if this button's Relations weren't threaded through
     *  (shouldn't happen via ReactionsRowAdapter, which always passes them). */
    public onContextMenu = (): void => {
        const { mxEvent, content, reactions } = this.props;
        // Null when every reaction on it was counted by its bridge (social/utils/reactionTallies.ts).
        if (reactions === undefined) return;
        Modal.createDialog(ReactionsDialog, { mxEvent, reactions, initialContent: content }, "mx_ReactionsDialog_wrapper");
    };

    public setHoveredOrFocused = (hoveredOrFocused: boolean): void => {
        this.hoveredOrFocused = hoveredOrFocused;
        this.snapshot.merge({ imageSrc: ReactionsRowButtonViewModel.getImageSrc(this.props, hoveredOrFocused) });
    };

    /** The custom emoji's name: the one given, or the first a reaction event carries. */
    private getShortcode(): string | undefined {
        if (this.props.shortcode) return this.props.shortcode;
        for (const event of this.props.reactionEvents) {
            const shortcode = REACTION_SHORTCODE_KEY.findIn<unknown>(event.getContent());
            if (typeof shortcode === "string" && shortcode) return shortcode;
        }
        return undefined;
    }

    public onClick = (): void => {
        const { client, mxEvent, myReactionEvent, content, disabled } = this.props;
        if (disabled) return;

        if (myReactionEvent) {
            void client.redactEvent(mxEvent.getRoomId()!, myReactionEvent.getId()!);
            return;
        }

        void client.sendEvent(mxEvent.getRoomId()!, EventType.Reaction, {
            "m.relates_to": {
                rel_type: RelationType.Annotation,
                event_id: mxEvent.getId()!,
                key: content,
            },
            // Haven: a custom emoji goes out with its name, as when it's picked from a pack, for the
            // clients and bridges that show or need it (MSC4027).
            ...(content.startsWith("mxc://") ? reactionShortcodeFields(this.getShortcode()) : {}),
        });
        dis.dispatch({ action: "message_sent" });
    };
}
