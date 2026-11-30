/*
 * Haven apps framework - a dialog with several ways to go on, and Cancel.
 */

import React, { type JSX, type ReactNode } from "react";

import Modal from "../../../../element-web/apps/web/src/Modal";
import BaseDialog from "../../../../element-web/apps/web/src/components/views/dialogs/BaseDialog";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";

export interface Choice<T extends string> {
    id: T;
    label: string;
    /** What choosing it means, under its button. */
    caption?: string;
    kind?: "primary" | "primary_outline" | "danger" | "danger_outline";
}

interface Props<T extends string> {
    title: string;
    description: ReactNode;
    choices: Choice<T>[];
    onFinished(this: void, choice?: T): void;
}

function ChoiceDialog<T extends string>({ title, description, choices, onFinished }: Props<T>): JSX.Element {
    return (
        <BaseDialog title={title} onFinished={() => onFinished()} className="haven_ChoiceDialog" hasCancel>
            <div className="haven_ChoiceDialog_description">{description}</div>
            <div className="haven_ChoiceDialog_choices">
                {choices.map(({ id, label, caption, kind }) => (
                    <div key={id} className="haven_ChoiceDialog_choice">
                        <AccessibleButton kind={kind ?? "primary_outline"} onClick={() => onFinished(id)}>
                            {label}
                        </AccessibleButton>
                        {caption && <span className="haven_ChoiceDialog_caption">{caption}</span>}
                    </div>
                ))}
                <div className="haven_ChoiceDialog_choice">
                    <AccessibleButton kind="secondary" onClick={() => onFinished()}>
                        Cancel
                    </AccessibleButton>
                </div>
            </div>
        </BaseDialog>
    );
}

/** Asks the user to choose. Resolves to their choice, or undefined when they canceled. */
export async function askChoice<T extends string>(
    title: string,
    description: ReactNode,
    choices: Choice<T>[],
): Promise<T | undefined> {
    const { finished } = Modal.createDialog(ChoiceDialog as typeof ChoiceDialog<T>, { title, description, choices });
    const [choice] = await finished;
    return choice;
}
