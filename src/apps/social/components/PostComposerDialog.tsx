/*
 * Social Overlay — PostComposerDialog
 *
 * Shared base for every "compose and send to a room" modal (RepostDialog's quote post, PostDialog's
 * plain post) — dialog chrome, textarea, room picker, and composer buttons are identical between
 * them; the only real difference is what (if anything) renders between the textarea and the footer,
 * and what sending actually does with the typed body. See RepostDialog.tsx/PostDialog.tsx for the
 * two callers.
 *
 * Modal.createDialog renders into its own separate React root (see Modal.tsx's reRender — it only
 * wraps dialog content with I18nContext/TooltipProvider, not MatrixClientContext), so
 * useMatrixClientContext() would return null in here. `client` is passed in explicitly from the
 * caller instead, and re-provided via MatrixClientContext.Provider so nested stock components that
 * DO expect context (PostComposerButtons's MessageComposerButtons chain) get a real client.
 */

import React, { type JSX, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import BaseDialog from "../../../../element-web/apps/web/src/components/views/dialogs/BaseDialog";
import MatrixClientContext from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { isProfileRoomType, isGroupRoomType } from "../utils/room-classifier";
import { canPostIn } from "../utils/social-actions";
import { useProfileRoomLink } from "../utils/useProfileRoomLink";
import { peekPendingRoomPick, clearPendingRoomPick } from "../utils/pendingRoomPick";
import { peekPendingComposerDraft, setPendingComposerDraft, clearPendingComposerDraft } from "../utils/pendingComposerDraft";
import { usePendingAttachment } from "../utils/postAttachment";
import { handleComposerPaste } from "../utils/pasteFile";
import { PostComposerButtons } from "./PostComposerButtons";
import { RoomPickerButton } from "./RoomPickerButton";
import { AttachmentShelf } from "./AttachmentShelf";
import { ComposerAutocomplete, type ComposerAutocompleteHandle } from "./ComposerAutocomplete";
import { EmojiRenderingTextarea } from "./EmojiRenderingTextarea";
import { type ICompletion } from "../../../../element-web/apps/web/src/autocomplete/Autocompleter";
import { registerComposerSendInterceptor } from "../../framework/composerSendInterceptor";
import { splitMedia, type StagedMedia } from "../utils/postEdit";

interface Props {
    client: MatrixClient;
    title: string;
    placeholder: string;
    sendButtonTitle: string;
    /** Rendered between the textarea and the room-picker/composer-buttons footer — e.g.
     *  RepostPreview for a quote post. Omitted entirely for a plain post. */
    extraContent?: JSX.Element;
    /** Prefills the composer body - used by PostDialog's "#/social?post=1&body=..." deep link
     *  (see pendingPostModal.ts). Only ever read once, on mount - not a controlled value. */
    initialBody?: string;
    /** Preselects the "Post to:" room - used when this dialog is opened as the scrolled-away
     *  fallback for an inline composer (see openScrolledAwayPostModal in SocialHomeView.tsx/
     *  SocialRoomView.tsx) so the popped-up composer targets the same room the inline one would
     *  have. Only ever read once, on mount, same as initialBody - the user's own RoomPickerButton
     *  choice (explicitRoomId) always wins over this afterward. */
    initialRoomId?: string;
    /** Stages a file (e.g. one just dropped/pasted while the inline composer this dialog is
     *  standing in for was scrolled out of view) straight into this dialog's own attachment shelf
     *  on open, exactly as if the user had picked it here themselves. Only ever read once, on
     *  mount. */
    initialFile?: File;
    /** Editing a post (see EditPostDialog.tsx): the post's room, which can't change, so there's
     *  no room picker. A location or voice message picked while editing goes into the post's
     *  shelf instead of being sent, and polls and stickers, which an edit can't turn a post into,
     *  aren't offered. */
    fixedRoomId?: string;
    /** Media the post already has, shown in the shelf until it's removed or replaced. */
    initialMedia?: StagedMedia | null;
    /** Lets it be sent with nothing written or attached (a quote post sent blank is a plain
     *  repost), with this as the send button's title while it's blank. */
    blankSendButtonTitle?: string;
    /** `media` is the shelf's already-uploaded media (only ever when editing), when there's no new `file`. */
    onSubmit: (body: string, targetRoomId: string, file?: File, media?: StagedMedia) => Promise<void>;
    onFinished: (sent?: boolean) => void;
}

export function PostComposerDialog({
    client,
    title,
    placeholder,
    sendButtonTitle,
    blankSendButtonTitle,
    extraContent,
    initialBody,
    initialRoomId,
    initialFile,
    fixedRoomId,
    initialMedia,
    onSubmit,
    onFinished,
}: Props): JSX.Element {
    const editing = fixedRoomId !== undefined;
    const myUserId = client.getUserId() ?? "";

    const postableRooms = useMemo(() => {
        return client.getRooms().filter((r) => {
            const type = r.currentState.getStateEvents("m.room.create", "")?.getContent()?.type;
            if (!isProfileRoomType(type) && !isGroupRoomType(type)) return false;
            return canPostIn(r, myUserId);
        });
    }, [client, myUserId]);

    // The profile room is always whatever room org.matrix.msc4501.social.profile_room_id names on
    // the user's own profile (see useProfileRoomLink) - no local guessing while it's still
    // resolving, since a user can genuinely have more than one room that locally looks like
    // "theirs" with no reliable way to tell which one the real link will resolve to.
    const profileRoomId = useProfileRoomLink(client, myUserId);
    const myProfileRoom = useMemo(() => {
        if (!profileRoomId) return null; // still loading (undefined) or confirmed unlinked (null)
        return postableRooms.find((r) => r.roomId === profileRoomId) ?? null;
    }, [postableRooms, profileRoomId]);

    // A derived value (not frozen state computed once at mount) so it tracks myProfileRoom as
    // profileRoomId resolves - see FeedPane's own identical explicitRoomId/selectedRoomId split in
    // SocialHomeView.tsx. explicitRoomId is only ever set by the user's own dropdown choice below;
    // until they do, this always reflects the real link once it resolves, rather than staying
    // stuck on whatever postableRooms[0] fallback happened to show at the moment this dialog first
    // opened.
    // Lazy initializer, not a plain useState(""): this component gets fully remounted with fresh
    // state every time RoomPickerButton opens/closes its own nested RoomPickerModal (see
    // pendingRoomPick.ts for why) - reading the bridge here is what makes the freshly-mounted
    // instance actually reflect the room that was just picked, since the plain onChange callback
    // below fires too late, on the already-unmounted previous instance.
    const [explicitRoomId, setExplicitRoomId] = useState(() => fixedRoomId ?? peekPendingRoomPick() ?? initialRoomId ?? "");

    // Only clears on this dialog's own real close (submitted or cancelled) - not on the fake
    // unmount above, since nothing has had a chance to re-set the bridge in between those two
    // cases. Prevents a later, unrelated fresh Post/Quote-post open from inheriting a stale pick.
    useEffect(() => clearPendingRoomPick, []);
    // postableRooms[0] is only a reasonable fallback once profileRoomId is *confirmed* absent
    // (null) - while it's still resolving (undefined), falling back to it too showed whatever
    // unrelated profile/group room happened to be first in postableRooms (e.g. a since-unlinked
    // old profile room, still joined) for the brief moment before the real link landed, flashing
    // its avatar/name before snapping to "Your Profile" - not just "no room selected yet".
    const targetRoomId =
        explicitRoomId || myProfileRoom?.roomId || (profileRoomId === null ? postableRooms[0]?.roomId : undefined) || "";
    // A pending draft (see pendingComposerDraft.ts) always wins over initialBody/initialFile - it
    // reflects an in-progress edit from immediately before the room-picker remount, strictly more
    // recent than whatever this dialog was originally opened with.
    const [body, setBody] = useState(() => peekPendingComposerDraft()?.body ?? initialBody ?? "");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [recorderSlot, setRecorderSlot] = useState<HTMLDivElement | null>(null);
    const { attachment, setFile: setAttachmentFile, clear: clearAttachmentFile } = usePendingAttachment();
    // The shelf holds one thing: a newly picked file, or media that's already uploaded.
    const [media, setMedia] = useState<StagedMedia | null>(initialMedia ?? null);
    const setFile = useCallback(
        (file: File) => {
            setMedia(null);
            setAttachmentFile(file);
        },
        [setAttachmentFile],
    );
    const clearAttachment = useCallback(() => {
        setMedia(null);
        clearAttachmentFile();
    }, [clearAttachmentFile]);

    // "@" user, "#" room and ":" emoji autocomplete (see ComposerAutocomplete.tsx and
    // SocialRoomView.tsx's identical use) - selection tracks the textarea's own cursor position,
    // kept in sync via onChange/onSelect/onClick/onKeyUp since a plain textarea has no dedicated
    // "selection changed" event of its own.
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const composerAutocompleteControlRef = useRef<ComposerAutocompleteHandle | null>(null);
    const [selection, setSelection] = useState({ start: 0, end: 0 });
    const pendingCursorPos = useRef<number | null>(null);
    useEffect(() => {
        if (pendingCursorPos.current !== null && textareaRef.current) {
            textareaRef.current.selectionStart = pendingCursorPos.current;
            textareaRef.current.selectionEnd = pendingCursorPos.current;
            pendingCursorPos.current = null;
        }
    }, [body]);
    const updateSelectionFrom = useCallback((el: HTMLTextAreaElement) => {
        setSelection({ start: el.selectionStart, end: el.selectionEnd });
    }, []);
    const handleConfirmCompletion = useCallback((completion: ICompletion) => {
        const { start, end } = completion.range;
        pendingCursorPos.current = start + completion.completion.length;
        setBody((b) => b.slice(0, start) + completion.completion + b.slice(end));
    }, []);

    // Stage the pending draft's file, or else initialFile, once on mount - same "read once, not a
    // controlled value" contract as initialBody above. setFile is stable (see usePendingAttachment),
    // so this genuinely only needs to run once regardless.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => {
        const draftFile = peekPendingComposerDraft()?.file;
        if (draftFile) setFile(draftFile);
        else if (initialFile) setFile(initialFile);
    }, []);

    // Kept fresh every render (not captured by value) so the unmount cleanup below - which only
    // ever runs once, with whatever closure it was created with on mount - can still see the
    // latest body/attachment rather than what they were when this instance was first mounted. Same
    // ref-kept-fresh pattern as PostComposerButtons.tsx's onFileSelectedRef.
    const bodyRef = useRef(body);
    useEffect(() => {
        bodyRef.current = body;
    });
    const attachmentRef = useRef(attachment);
    useEffect(() => {
        attachmentRef.current = attachment;
    });
    // Set just before onFinished on a real close (submitted or cancelled) - distinguishes that
    // from the room-picker's fake unmount below, since both look identical to React (a plain
    // unmount) but need opposite handling: a real close should clear the bridge so a later,
    // unrelated Post/Quote-post open doesn't inherit a stale draft; the fake unmount should stash
    // one so the *next* instance (mounted moments later once the picker closes) can recover it.
    const isClosingRef = useRef(false);
    useEffect(() => {
        return () => {
            if (isClosingRef.current) {
                clearPendingComposerDraft();
            } else {
                setPendingComposerDraft({ body: bodyRef.current, file: attachmentRef.current?.file ?? null });
            }
        };
    }, []);

    // While editing, a location or voice message picked from the composer buttons replaces the
    // shelf's contents instead of going out as a message of its own (see composerSendInterceptor.ts).
    useEffect(() => {
        if (!editing || !targetRoomId) return;
        return registerComposerSendInterceptor(targetRoomId, (_roomId, content) => {
            clearAttachmentFile();
            setMedia(splitMedia(content).media);
        });
    }, [editing, targetRoomId, clearAttachmentFile]);

    const handleSubmit = useCallback(
        async (e?: React.SyntheticEvent): Promise<void> => {
            e?.preventDefault();
            const blank = !body.trim() && !attachment && !media;
            if ((blank && blankSendButtonTitle === undefined) || !targetRoomId) return;
            // Same guard as FeedPane's handleFeedPost in SocialHomeView.tsx: without an explicit
            // user choice, targetRoomId falls back to postableRooms[0] while the real
            // profile_room_id link is still resolving, not necessarily the user's own profile
            // room. Block sending rather than risk silently posting to the wrong room.
            if (!explicitRoomId && profileRoomId === undefined) return;
            setBusy(true);
            setError(null);
            try {
                await onSubmit(body.trim(), targetRoomId, attachment?.file, attachment ? undefined : (media ?? undefined));
                isClosingRef.current = true;
                onFinished(true);
            } catch (err: unknown) {
                setError(err instanceof Error ? err.message : "Failed to post");
                setBusy(false);
            }
        },
        [body, targetRoomId, explicitRoomId, profileRoomId, attachment, media, blankSendButtonTitle, onSubmit, onFinished],
    );

    const targetRoom = targetRoomId ? client.getRoom(targetRoomId) : null;
    const isBlank = !body.trim() && !attachment && !media;

    return (
        <MatrixClientContext.Provider value={client}>
            <BaseDialog
                className="social_PostComposerDialog"
                title={title}
                hasCancel
                onFinished={() => {
                    isClosingRef.current = true;
                    onFinished(false);
                }}
            >
                <form className="social_PostComposerDialog_form" onSubmit={handleSubmit}>
                    <div className="social_ComposeBox_inputWrap">
                        {targetRoom && (
                            <ComposerAutocomplete
                                room={targetRoom}
                                query={body}
                                selectionStart={selection.start}
                                selectionEnd={selection.end}
                                onConfirm={handleConfirmCompletion}
                                onCompletionsChange={() => {}}
                                controlRef={composerAutocompleteControlRef}
                            />
                        )}
                        <EmojiRenderingTextarea
                            room={targetRoom ?? undefined}
                            ref={textareaRef}
                            className="social_ComposeBox_input"
                            placeholder={placeholder}
                            value={body}
                            onChange={(e) => {
                                setBody(e.target.value);
                                updateSelectionFrom(e.target);
                            }}
                            onSelect={(e) => updateSelectionFrom(e.currentTarget)}
                            onClick={(e) => updateSelectionFrom(e.currentTarget)}
                            onKeyUp={(e) => updateSelectionFrom(e.currentTarget)}
                            onPaste={handleComposerPaste}
                            onKeyDown={(e) => {
                                if (composerAutocompleteControlRef.current?.hasCompletions()) {
                                    if (e.key === "ArrowUp") {
                                        e.preventDefault();
                                        composerAutocompleteControlRef.current.moveSelection(-1);
                                        return;
                                    }
                                    if (e.key === "ArrowDown") {
                                        e.preventDefault();
                                        composerAutocompleteControlRef.current.moveSelection(1);
                                        return;
                                    }
                                    if (e.key === "Enter" || e.key === "Tab") {
                                        if (composerAutocompleteControlRef.current.confirmSelection()) {
                                            e.preventDefault();
                                            return;
                                        }
                                    }
                                    if (e.key === "Escape") {
                                        e.preventDefault();
                                        composerAutocompleteControlRef.current.close();
                                        return;
                                    }
                                }
                                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                                    e.preventDefault();
                                    void handleSubmit();
                                }
                            }}
                            disabled={busy}
                            rows={3}
                            autoFocus
                        />
                    </div>
                    {(attachment ?? media) && (
                        <AttachmentShelf attachment={(attachment ?? media)!} uploading={busy} onRemove={clearAttachment} />
                    )}
                    {extraContent}
                    {error && <p className="social_Error">{error}</p>}
                    <div className="social_ComposeBox_recorderSlot" ref={setRecorderSlot} />
                    <div className="social_PostComposerDialog_footer">
                        {!editing && (
                            <div className="social_ComposeBox_roomPicker">
                                <span className="social_ComposeBox_label">Post to:</span>
                                <RoomPickerButton
                                    client={client}
                                    value={targetRoomId}
                                    myProfileRoomId={myProfileRoom?.roomId}
                                    onChange={setExplicitRoomId}
                                />
                            </div>
                        )}
                        {targetRoom && !busy && (
                            <PostComposerButtons
                                room={targetRoom}
                                addEmoji={(emoji) => {
                                    setBody((b) => b + emoji);
                                    return true;
                                }}
                                canSubmit={
                                    (!isBlank || blankSendButtonTitle !== undefined) &&
                                    (!!explicitRoomId || profileRoomId !== undefined)
                                }
                                editing={editing}
                                onSubmit={() => void handleSubmit()}
                                sendButtonTitle={(isBlank && blankSendButtonTitle) || sendButtonTitle}
                                recorderSlot={recorderSlot}
                                onFileSelected={setFile}
                            />
                        )}
                    </div>
                </form>
            </BaseDialog>
        </MatrixClientContext.Provider>
    );
}
