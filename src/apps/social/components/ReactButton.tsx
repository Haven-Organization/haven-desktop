/*
 * Social Overlay - ReactButton
 *
 * The action bar's React button, right of Like, as on Haven Android: clicking it opens the stock
 * ReactionPicker (the popup "React" opens on messages in the room timeline) to react with any
 * emoji. In a room the user isn't in, onBlocked runs instead (SocialEventTile shows why it can't
 * be done), as the picker sends its reaction with no way to catch a failure.
 */

import React, { type JSX, useRef, useState } from "react";
import { type MatrixEvent } from "matrix-js-sdk/src/matrix";
import { ReactionAddIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import ContextMenu, { aboveLeftOf } from "../../../../element-web/apps/web/src/components/structures/ContextMenu";
import ReactionPicker from "../../../../element-web/apps/web/src/components/views/emojipicker/ReactionPicker";

interface Props {
    event: MatrixEvent;
    /** Called whenever a reaction is sent from the picker - see ReactionPicker's own onReact doc. */
    onReact?: () => void;
    /** False shows onBlocked instead of the picker. */
    canReact: boolean;
    onBlocked?: () => void;
    disabled?: boolean;
}

export function ReactButton({ event, onReact, canReact, onBlocked, disabled }: Props): JSX.Element {
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);

    return (
        <>
            <button
                ref={buttonRef}
                className={`social_EventTile_actionBtn${open ? " social_EventTile_actionBtn--active" : ""}`}
                onClick={() => {
                    if (!canReact) onBlocked?.();
                    else setOpen((wasOpen) => !wasOpen);
                }}
                disabled={disabled}
                aria-label="React"
                title="React"
                aria-haspopup="dialog"
                aria-expanded={open}
            >
                <ReactionAddIcon />
            </button>

            {open && buttonRef.current && (
                <ContextMenu
                    {...aboveLeftOf(buttonRef.current.getBoundingClientRect())}
                    onFinished={() => setOpen(false)}
                    managed={false}
                >
                    <ReactionPicker mxEvent={event} onFinished={() => setOpen(false)} onReact={onReact} />
                </ContextMenu>
            )}
        </>
    );
}
