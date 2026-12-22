/*
 * Haven apps framework - the user's note on someone, in their profile in the right panel (MSC4441).
 * It shows the note, or "Add Note...", and turns into a text box where it is, when clicked.
 */

import React, { type JSX, useCallback, useState } from "react";
import { IconButton } from "@vector-im/compound-web";
import CheckIcon from "@vector-im/compound-design-tokens/assets/web/icons/check";
import CloseIcon from "@vector-im/compound-design-tokens/assets/web/icons/close";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { _t } from "../../../../element-web/apps/web/src/languageHandler";
import { useAccountData } from "../accountData";
import { getProfileNote, PROFILE_ANNOTATIONS_TYPES, setProfileNote } from "./profileNotes";

/** The note on `userId`, kept up to date as it changes, here or on another device. */
function useProfileNote(client: MatrixClient, userId: string): string | undefined {
    const read = useCallback((cli: MatrixClient) => getProfileNote(cli, userId), [userId]);
    return useAccountData(client, PROFILE_ANNOTATIONS_TYPES, read);
}

/** Nothing without a client that has account data, as in some views' tests. */
export function ProfileNoteSection({ userId }: { userId: string }): JSX.Element | null {
    const client = useMatrixClientContext() as MatrixClient | null;
    if (typeof client?.getAccountData !== "function" || typeof client.on !== "function") return null;
    return (
        <div className="haven_ProfileNoteSection">
            <h3 className="haven_ProfileNoteSection_heading">{_t("user_info|note_label")}</h3>
            <ProfileNote client={client} userId={userId} />
        </div>
    );
}

function ProfileNote({ client, userId }: { client: MatrixClient; userId: string }): JSX.Element {
    const note = useProfileNote(client, userId);
    // The text being typed, while the note is being edited.
    const [draft, setDraft] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState(false);

    const original = note ?? "";
    const changed = draft !== null && draft !== original;

    const startEditing = (): void => {
        setDraft(original);
        setError(false);
    };
    const cancel = (): void => {
        setDraft(null);
        setError(false);
    };
    const save = async (): Promise<void> => {
        if (draft === null || saving) return;
        if (!changed) return cancel();
        setSaving(true);
        setError(false);
        try {
            await setProfileNote(client, userId, draft);
            setDraft(null);
        } catch (e) {
            logger.warn("Couldn't save the profile note", e);
            setError(true);
        } finally {
            setSaving(false);
        }
    };

    if (draft === null) {
        return (
            <button
                type="button"
                className={
                    note ? "haven_ProfileNote haven_ProfileNote_text" : "haven_ProfileNote haven_ProfileNote_add"
                }
                onClick={startEditing}
                title={note ? _t("user_info|note_edit") : undefined}
            >
                {note ?? _t("user_info|note_add")}
            </button>
        );
    }

    return (
        <div
            className="haven_ProfileNote haven_ProfileNote_editing"
            onBlur={(ev) => {
                // Left without typing anything: back to how it was. Typed text stays until it's
                // saved or cancelled.
                if (!changed && !ev.currentTarget.contains(ev.relatedTarget as Node | null)) cancel();
            }}
        >
            <div className="haven_ProfileNote_row">
                <textarea
                    className="haven_ProfileNote_input"
                    value={draft}
                    placeholder={_t("user_info|note_add")}
                    aria-label={_t("user_info|note_label")}
                    // oxlint-disable-next-line jsx-a11y/no-autofocus -- it opens on a click, to be typed in
                    autoFocus
                    onFocus={(ev) => {
                        const end = ev.currentTarget.value.length;
                        ev.currentTarget.setSelectionRange(end, end);
                    }}
                    disabled={saving}
                    onChange={(ev) => setDraft(ev.target.value)}
                    onKeyDown={(ev) => {
                        if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
                            ev.preventDefault();
                            void save();
                        } else if (ev.key === "Escape") {
                            ev.preventDefault();
                            ev.stopPropagation();
                            cancel();
                        }
                    }}
                />
                {changed && (
                    <div className="haven_ProfileNote_actions">
                        <IconButton
                            type="button"
                            size="28px"
                            tooltip={_t("user_info|note_save")}
                            aria-label={_t("user_info|note_save")}
                            disabled={saving}
                            onClick={() => void save()}
                        >
                            <CheckIcon />
                        </IconButton>
                        <IconButton
                            type="button"
                            size="28px"
                            tooltip={_t("action|cancel")}
                            aria-label={_t("action|cancel")}
                            disabled={saving}
                            onClick={cancel}
                        >
                            <CloseIcon />
                        </IconButton>
                    </div>
                )}
            </div>
            {error && (
                <div className="haven_ProfileNote_error" role="alert">
                    {_t("user_info|note_save_failed")}
                </div>
            )}
        </div>
    );
}
