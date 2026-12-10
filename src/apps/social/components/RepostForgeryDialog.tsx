/*
 * Social Overlay - RepostForgeryDialog
 *
 * Asked before reposting or quoting the original post behind a repost whose copy of it doesn't
 * match the real post (a possible forgery), so the card may not show what the post really says. The
 * user picks between doing nothing, reposting or quoting the repost itself (card and all, still
 * attributed to whoever reposted it), or the original anyway, as its author really posted it.
 */

import React, { type JSX } from "react";

import BaseDialog from "../../../../element-web/apps/web/src/components/views/dialogs/BaseDialog";
import DialogButtons from "../../../../element-web/apps/web/src/components/views/elements/DialogButtons";

/** What the user chose; undefined when they cancelled. */
export type RepostForgeryChoice = "repost" | "original" | undefined;

interface Props {
    /** Who the copy claims wrote the post. */
    authorName: string;
    /** Whether the user is reposting or quoting. */
    action: "repost" | "quote";
    onFinished: (choice?: RepostForgeryChoice) => void;
}

export function RepostForgeryDialog({ authorName, action, onFinished }: Props): JSX.Element {
    const verb = action === "quote" ? "Quote" : "Repost";
    return (
        <BaseDialog
            className="social_RepostForgeryDialog"
            onFinished={() => onFinished(undefined)}
            title="Possible forgery"
        >
            <p>
                This repost's copy of {authorName}'s post doesn't match the original post, so it may not show what{" "}
                {authorName} really posted.
            </p>
            <p>
                {action === "quote" ? "Quoting anyway quotes" : "Reposting anyway reposts"} the original post as{" "}
                {authorName} posted it, not the copy shown here.
            </p>
            <DialogButtons
                primaryButton={`${verb} anyway`}
                primaryButtonClass="danger"
                onPrimaryButtonClick={() => onFinished("original")}
                cancelButton="Cancel"
                onCancel={() => onFinished(undefined)}
            >
                <button type="button" onClick={() => onFinished("repost")}>
                    {verb} the repost
                </button>
            </DialogButtons>
        </BaseDialog>
    );
}
