/*
Copyright 2026 New Vector Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type MatrixEvent, type Relations, RelationsEvent } from "matrix-js-sdk/src/matrix";
import classNames from "classnames";
import { SearchIcon, StickerIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import BaseDialog from "./BaseDialog";
import FindPackDialog from "./FindPackDialog";
import AddToPackDialog from "./AddToPackDialog";
import ImageView from "../elements/ImageView";
import AccessibleButton from "../elements/AccessibleButton";
import MemberAvatar from "../avatars/MemberAvatar";
import { CardContext } from "../right_panel/context";
import { _t } from "../../../languageHandler";
import Modal from "../../../Modal";
import dis from "../../../dispatcher/dispatcher";
import { Action } from "../../../dispatcher/actions";
import { type ViewUserPayload } from "../../../dispatcher/payloads/ViewUserPayload";
import { MatrixClientPeg } from "../../../MatrixClientPeg";
import { mediaFromMxc } from "../../../customisations/Media";
import { isEmojiOnly, unicodeToShortcode } from "../../../HtmlUtils";
import { getImageSourcePackGroups, getImageSourcePackRefs } from "../../../utils/imageSourcePacks";
import { REACTION_SHORTCODE_KEY } from "../../../viewmodels/room/timeline/event-tile/reactions/reactionShortcode";
import { getReactionGroups, type ReactionGroup } from "../rooms/EventTile/ReactionsRowAdapter";
import { usePostCounts } from "../../../../../../../src/apps/social/utils/postCounts";
import { getReactionTallies, type ReactionTally } from "../../../../../../../src/apps/social/utils/reactionTallies";

interface IProps {
    mxEvent: MatrixEvent;
    /** Null when there are none on Matrix, only ones its bridge counted. */
    reactions: Relations | null;
    /** Haven: pre-selects this reaction's own group in the left rail - set when opened via
     *  right-clicking a specific reaction pill (see ReactionsRowButtonViewModel's onContextMenu),
     *  left unset when opened via the "..." menu's own generic "Reactions" option. */
    initialContent?: string;
    onFinished(): void;
}

/** A reaction group's own display shortcode, e.g. ":laughing:" for a real unicode emoji, or a
 *  custom emoji's own com.beeper.reaction.shortcode metadata (already ":wrapped:" in colons at the
 *  source, same convention unicodeToShortcode itself uses) - undefined when neither is available
 *  (an mxc:// custom reaction sent by a client that never attached shortcode metadata). Mirrors
 *  ReactionsRowButtonTooltipViewModel's own identical logic - kept in sync deliberately since both
 *  are "what should this reaction be called" for the same underlying data. */
function reactionGroupShortName(group: ReactionTally): string | undefined {
    const unicodeShortcode = unicodeToShortcode(group.content);
    if (unicodeShortcode) return unicodeShortcode;
    for (const event of group.events) {
        const shortcode = REACTION_SHORTCODE_KEY.findIn<string>(event.getContent());
        if (shortcode) return shortcode;
    }
    return group.shortcode;
}

/** Haven: "view reactions" modal - opened from MessageContextMenu's own "Reactions" option (shown
 *  whenever the event has at least one reaction) and from right-clicking a reaction pill directly
 *  (see ReactionsRowButtonViewModel.onContextMenu, which passes initialContent). Modeled on Sable's
 *  own reactions modal (a left rail of reaction groups, a right pane listing who reacted with the
 *  selected group) - deliberately given a larger fixed minimum size than Sable's own version, which
 *  dynamically shrinks to fit its content and ends up cramped for anything but a handful of reactors. */
export default function ReactionsDialog({ mxEvent, reactions, initialContent, onFinished }: IProps): JSX.Element {
    const client = MatrixClientPeg.safeGet();
    const room = client.getRoom(mxEvent.getRoomId());
    const card = useContext(CardContext);

    const [reactionGroups, setReactionGroups] = useState<ReactionGroup[]>(() => getReactionGroups(reactions));
    // Dedupe by sender per Matrix spec, same as the timeline's own reaction pills (ReactionsRowAdapter) -
    // so the counts shown here always match what's already visible under the event.
    // They include the reactions a bridged post's bridge counted on the network it's from.
    const bridgeCounts = usePostCounts(client, room, mxEvent);
    const dedupedGroups = useMemo<ReactionTally[]>(
        () => getReactionTallies(reactionGroups, bridgeCounts, { withLikes: true }),
        [reactionGroups, bridgeCounts],
    );
    const [selectedContent, setSelectedContent] = useState<string | undefined>(
        () => initialContent ?? dedupedGroups[0]?.content,
    );

    useEffect(() => {
        if (!reactions) return;
        const update = (): void => setReactionGroups(getReactionGroups(reactions));
        reactions.on(RelationsEvent.Add, update);
        reactions.on(RelationsEvent.Remove, update);
        reactions.on(RelationsEvent.Redaction, update);
        return () => {
            reactions.off(RelationsEvent.Add, update);
            reactions.off(RelationsEvent.Remove, update);
            reactions.off(RelationsEvent.Redaction, update);
        };
    }, [reactions]);

    // If the selected group's own last reaction just got redacted out from under us, fall back to
    // whatever group is now first rather than showing an empty right pane forever.
    useEffect(() => {
        if (!dedupedGroups.some((group) => group.content === selectedContent)) {
            setSelectedContent(dedupedGroups[0]?.content);
        }
    }, [dedupedGroups, selectedContent]);

    const selectedGroup = dedupedGroups.find((group) => group.content === selectedContent);
    const selectedEvents = selectedGroup?.events ?? [];

    const handleFindPack = useCallback((event: MatrixEvent) => {
        const packs = getImageSourcePackGroups(event);
        if (!packs.length) return;
        Modal.createDialog(FindPackDialog, { packs }, "mx_FindPackDialog_wrapper");
    }, []);

    // Haven: the same dialog as the message menu's own "Add to Pack", for the selected custom
    // emoji. A reaction is not a message with an image of its own, so the image is passed in
    // directly, with the shortcode and pack reference whichever reaction event carried them.
    const handleAddToPack = useCallback((group: ReactionTally) => {
        const shortcode = reactionGroupShortName(group)?.replace(/^:|:$/g, "");
        const packRef = group.events.flatMap((event) => getImageSourcePackRefs(event))[0];
        Modal.createDialog(
            AddToPackDialog,
            { image: { mxcUrl: group.content, body: shortcode, shortcode, usage: ["emoticon"], packRef } },
            "mx_AddToPackDialog_wrapper",
        );
    }, []);

    const handleViewImage = useCallback(
        (src: string, name: string) => {
            // Haven: close this dialog first - otherwise it stays open, stacked on top of the
            // lightbox it just opened.
            onFinished();
            Modal.createDialog(ImageView, { src, name }, "mx_Dialog_lightbox", undefined, true);
        },
        [onFinished],
    );

    const handleViewUser = useCallback(
        (member: NonNullable<ViewUserPayload["member"]>) => {
            // Haven: close this dialog first - otherwise it stays open, stacked above the member
            // right panel it just opened.
            onFinished();
            dis.dispatch<ViewUserPayload>({ action: Action.ViewUser, member, push: card.isCard });
        },
        [card.isCard, onFinished],
    );

    /** Someone's avatar and what to say next to it, which opens their profile if they're in the room. */
    const renderIdentity = (userId: string, label: (name: string) => string): JSX.Element => {
        const member = room?.getMember(userId) ?? null;
        const content = (
            <>
                <MemberAvatar member={member} fallbackUserId={userId} size="32px" />
                <span className="mx_ReactionsDialog_userName">{label(member?.name ?? userId)}</span>
            </>
        );
        if (!member) return <div className="mx_ReactionsDialog_userIdentity">{content}</div>;
        return (
            <AccessibleButton className="mx_ReactionsDialog_userIdentity" onClick={() => handleViewUser(member)}>
                {content}
            </AccessibleButton>
        );
    };

    const shortName = selectedGroup && reactionGroupShortName(selectedGroup);
    const title = shortName
        ? _t("timeline|reactions|dialog_title", { shortName })
        : _t("timeline|reactions|dialog_title_generic");

    const selectedIsCustomImage = selectedGroup?.content.startsWith("mxc://") ?? false;
    const selectedImageSrc = selectedIsCustomImage
        ? (mediaFromMxc(selectedGroup!.content).srcHttp ?? undefined)
        : undefined;
    // Haven: isEmojiOnly too - see ReactionsRowButtonViewModel's isEmoji for why (skin-tone variants).
    const selectedIsRealEmoji =
        !selectedIsCustomImage &&
        !!selectedGroup &&
        (!!unicodeToShortcode(selectedGroup.content) || isEmojiOnly(selectedGroup.content));

    return (
        <BaseDialog
            className="mx_ReactionsDialog"
            aria-label={title}
            hasCancel
            onFinished={onFinished}
            fixedWidth={false}
        >
            <div className="mx_ReactionsDialog_body">
                <ul className="mx_ReactionsDialog_rail">
                    {dedupedGroups.map((group) => (
                        <ReactionsDialogRailItem
                            key={group.content}
                            group={group}
                            selected={group.content === selectedContent}
                            onSelect={() => setSelectedContent(group.content)}
                        />
                    ))}
                </ul>
                <div className="mx_ReactionsDialog_usersPane">
                    <div className="mx_ReactionsDialog_usersHeader">
                        {selectedIsCustomImage && selectedImageSrc ? (
                            <AccessibleButton
                                className="mx_ReactionsDialog_usersHeaderImageButton"
                                onClick={() => handleViewImage(selectedImageSrc, shortName ?? title)}
                                title={_t("action|view")}
                            >
                                <img
                                    className="mx_ReactionsDialog_usersHeaderImage"
                                    src={selectedImageSrc}
                                    alt={shortName ?? ""}
                                />
                            </AccessibleButton>
                        ) : (
                            <span
                                className={classNames("mx_ReactionsDialog_usersHeaderContent", {
                                    mx_ReactionsDialog_usersHeaderContent_emoji: selectedIsRealEmoji,
                                })}
                                aria-hidden="true"
                                // Haven: a freeform reaction (no real emoji shortcode) truncates to a
                                // fixed width right below (see _ReactionsDialog.pcss's own doc on
                                // .mx_ReactionsDialog_usersHeaderContent) - without this, two
                                // different long reactions sharing the same truncated prefix (e.g.
                                // "LOOOOOO...") became indistinguishable at a glance. A native title
                                // tooltip shows the real, untruncated text on hover.
                                title={!selectedIsRealEmoji ? selectedGroup?.content : undefined}
                            >
                                {selectedGroup?.content}
                            </span>
                        )}
                        <span className="mx_ReactionsDialog_usersHeaderTitle">{title}</span>
                        {selectedIsCustomImage && selectedGroup && (
                            <AccessibleButton
                                className="mx_ReactionsDialog_addToPack"
                                onClick={() => handleAddToPack(selectedGroup)}
                                title={_t("timeline|context_menu|add_to_pack")}
                            >
                                <StickerIcon width="20px" height="20px" />
                            </AccessibleButton>
                        )}
                    </div>
                    <ul className="mx_ReactionsDialog_users">
                        {selectedEvents.map((event) => {
                            const sender = event.getSender()!;
                            const hasPackRef = getImageSourcePackGroups(event).length > 0;
                            return (
                                <li key={sender} className="mx_ReactionsDialog_user">
                                    {renderIdentity(sender, (name) => name)}
                                    {hasPackRef && (
                                        <AccessibleButton
                                            className="mx_ReactionsDialog_findPack"
                                            onClick={() => handleFindPack(event)}
                                            title={_t("timeline|reactions|dialog_find_pack")}
                                        >
                                            <SearchIcon width="18px" height="18px" />
                                        </AccessibleButton>
                                    )}
                                </li>
                            );
                        })}
                        {!!selectedGroup?.tallied && bridgeCounts?.sender && (
                            <li className="mx_ReactionsDialog_user mx_ReactionsDialog_tally">
                                {renderIdentity(bridgeCounts.sender, (name) =>
                                    _t("timeline|reactions|dialog_tallied_by", { count: selectedGroup.tallied, name }),
                                )}
                            </li>
                        )}
                    </ul>
                </div>
            </div>
        </BaseDialog>
    );
}

function ReactionsDialogRailItem({
    group,
    selected,
    onSelect,
}: {
    group: ReactionTally;
    selected: boolean;
    onSelect: () => void;
}): JSX.Element {
    const isCustomImage = group.content.startsWith("mxc://");
    const shortName = reactionGroupShortName(group);
    // Haven: a genuine unicode emoji (has a resolvable shortcode) gets a bigger glyph than a
    // freeform text reaction (an arbitrary word, which needs to stay small enough to have a real
    // chance of fitting the rail's fixed width on one line - see overflow-wrap below). isEmojiOnly
    // also counts skin-tone variants and other emoji missing from the shortcode table.
    const isRealEmoji = !isCustomImage && (!!unicodeToShortcode(group.content) || isEmojiOnly(group.content));
    // Haven: a freeform reaction has no shortName (reactionGroupShortName can't find one) and now
    // clamps to 2 lines with an ellipsis (see _ReactionsDialog.pcss's own doc on
    // .mx_ReactionsDialog_railItemContent) - without its own tooltip, two different long
    // reactions sharing the same truncated prefix became indistinguishable at a glance. Falls
    // back to the full, untruncated group.content in that case rather than showing nothing.
    const tooltip = shortName ?? (!isCustomImage && !isRealEmoji ? group.content : undefined);

    return (
        <li>
            <AccessibleButton
                className="mx_ReactionsDialog_railItem"
                aria-pressed={selected}
                onClick={onSelect}
                title={tooltip}
            >
                {isCustomImage ? (
                    <img
                        className="mx_ReactionsDialog_railItemImage"
                        src={mediaFromMxc(group.content).srcHttp ?? undefined}
                        alt={shortName ?? ""}
                    />
                ) : (
                    <span
                        className={classNames("mx_ReactionsDialog_railItemContent", {
                            mx_ReactionsDialog_railItemContent_emoji: isRealEmoji,
                        })}
                        aria-hidden="true"
                    >
                        {group.content}
                    </span>
                )}
                <span className="mx_ReactionsDialog_railItemCount">{group.count}</span>
            </AccessibleButton>
        </li>
    );
}
