/*
 * Haven - the world relay's questions. They can't be answered from inside the app's frame, and take
 * no answer for a moment, so a click or key meant for the game isn't one. Cancel has the focus.
 */

import React, { type JSX, useEffect, useState } from "react";

import Modal from "../../../../element-web/apps/web/src/Modal";
import BaseDialog from "../../../../element-web/apps/web/src/components/views/dialogs/BaseDialog";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import StyledCheckbox from "../../../../element-web/apps/web/src/components/views/elements/StyledCheckbox";
import { type Question } from "./relay";

const WAIT_MS = 1000;

interface Props extends Omit<Question, "remember"> {
    rememberLabel?: string;
    cancelLabel?: string;
    onFinished(this: void, confirmed?: boolean, remember?: boolean): void;
}

function RelayQuestion(props: Props): JSX.Element {
    const { title, message, confirmLabel, danger, rememberLabel, cancelLabel, onFinished } = props;
    const [ready, setReady] = useState(false);
    const [remember, setRemember] = useState(false);
    useEffect(() => {
        const timer = setTimeout(() => setReady(true), WAIT_MS);
        return () => clearTimeout(timer);
    }, []);
    return (
        <BaseDialog title={title} onFinished={() => onFinished(false)} className="haven_ChoiceDialog" hasCancel>
            <div
                className="haven_ChoiceDialog_description"
                style={{
                    whiteSpace: "pre-line",
                    overflowWrap: "anywhere",
                    maxHeight: "50vh",
                    overflowY: "auto",
                }}
            >
                {/* Each quoted text keeps its direction to itself: right-to-left text would move what's after it. */}
                {message.split(/(\u201c[^\u201d]*\u201d)/).map((part, i) => (i % 2 ? <bdi key={i}>{part}</bdi> : part))}
            </div>
            {rememberLabel && (
                // As far from the text above as the buttons below are from it.
                <div style={{ marginTop: "var(--cpd-space-5x)" }}>
                    <StyledCheckbox checked={remember} onChange={(e) => setRemember(e.target.checked)}>
                        {rememberLabel}
                    </StyledCheckbox>
                </div>
            )}
            <div className="haven_ChoiceDialog_choices">
                <div className="haven_ChoiceDialog_choice">
                    <AccessibleButton
                        kind={danger ? "danger" : "primary"}
                        disabled={!ready}
                        onClick={() => onFinished(true, remember)}
                    >
                        {confirmLabel}
                    </AccessibleButton>
                </div>
                <div className="haven_ChoiceDialog_choice">
                    <AccessibleButton kind="secondary" autoFocus onClick={() => onFinished(false, remember)}>
                        {cancelLabel ?? "Cancel"}
                    </AccessibleButton>
                </div>
            </div>
        </BaseDialog>
    );
}

/** Asks the user. `close` (once it aborts) takes the question away unanswered. */
export async function askRelayQuestion(
    question: Question & { cancelLabel?: string; rememberLabel?: string },
    close: AbortSignal,
): Promise<boolean | undefined> {
    if (close.aborted) return undefined;
    const { remember, rememberLabel, ...props } = question;
    const handle = Modal.createDialog(RelayQuestion, {
        ...props,
        rememberLabel: remember ? (rememberLabel ?? "Don't ask about public worlds again") : undefined,
    });
    const onAbort = (): void => handle.close();
    close.addEventListener("abort", onAbort);
    const [confirmed, remembered] = await handle.finished;
    close.removeEventListener("abort", onAbort);
    if (close.aborted) return undefined;
    if (remembered && (confirmed || question.rememberOnCancel)) remember?.();
    return confirmed;
}
