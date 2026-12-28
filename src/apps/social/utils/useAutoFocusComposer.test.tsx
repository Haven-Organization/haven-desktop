// @vitest-environment happy-dom
// A Social page opened from the room list starts with the cursor in its post composer.
import React, { useRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";

import { useAutoFocusComposer } from "./useAutoFocusComposer";

function Page({ enabled = true, shown = true, threadOpen = false }): React.JSX.Element {
    const ref = useRef<HTMLTextAreaElement>(null);
    useAutoFocusComposer(enabled, shown, threadOpen, ref);
    return shown && !threadOpen ? <textarea ref={ref} data-testid="composer" defaultValue="draft" /> : <div />;
}

const composer = (): HTMLTextAreaElement | null => document.querySelector("[data-testid=composer]");

describe("useAutoFocusComposer", () => {
    afterEach(() => {
        cleanup();
        document.body.innerHTML = "";
    });

    it("focuses the composer, with the cursor after any draft", () => {
        render(<Page />);
        expect(document.activeElement).toBe(composer());
        expect(composer()!.selectionStart).toBe("draft".length);
    });

    it("does nothing unless enabled", () => {
        render(<Page enabled={false} />);
        expect(document.activeElement).not.toBe(composer());
    });

    it("waits for the composer to show", () => {
        const { rerender } = render(<Page shown={false} />);
        rerender(<Page shown />);
        expect(document.activeElement).toBe(composer());
    });

    it("leaves the composer alone after opening straight into a thread", () => {
        const { rerender } = render(<Page threadOpen />);
        rerender(<Page />);
        expect(document.activeElement).not.toBe(composer());
    });

    it("doesn't take the cursor from another box you're typing in", () => {
        const other = document.createElement("input");
        document.body.appendChild(other);
        other.focus();
        render(<Page />);
        expect(document.activeElement).toBe(other);
    });
});
