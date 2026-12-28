/*
 * Social Overlay - useAutoFocusComposer
 *
 * Puts the cursor in a page's post composer when the page opens, as a chat room does with its
 * message box. Once per mount, as soon as the composer shows (whether you may post can arrive a
 * moment after mount). Not when the visit opens straight into a post's thread, and not when
 * you're already typing in some other box.
 */

import { type RefObject, useEffect, useRef } from "react";

export function useAutoFocusComposer(
    enabled: boolean,
    composerShown: boolean,
    threadOpen: boolean,
    textareaRef: RefObject<HTMLTextAreaElement | null>,
): void {
    const done = useRef(false);
    useEffect(() => {
        if (!enabled || done.current) return;
        if (threadOpen) {
            done.current = true;
            return;
        }
        const textarea = textareaRef.current;
        if (!composerShown || !textarea) return;
        done.current = true;
        const active = document.activeElement;
        if (active instanceof HTMLElement && (active.isContentEditable || active.matches("input, textarea, select"))) {
            return;
        }
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }, [enabled, composerShown, threadOpen, textareaRef]);
}
