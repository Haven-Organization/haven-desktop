// @vitest-environment happy-dom
// The account button in a post dialog: closing its menu with Escape must not close the dialog.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Room } from "matrix-js-sdk/src/matrix";

vi.mock("../../framework/multiAccount/SendAsButton", async () => {
    const { createPortal } = await import("react-dom");
    return {
        SendAsButton: () => (
            <>
                <button type="button">Account</button>
                {createPortal(<button type="button">Menu item</button>, document.body)}
            </>
        ),
    };
});

import { PostSendAsButton } from "./PostSendAsButton";

describe("PostSendAsButton", () => {
    it("keeps the menu's key presses from the dialog, but not the button's own", async () => {
        const onKeyDown = vi.fn();
        render(
            <div onKeyDown={onKeyDown}>
                <PostSendAsButton
                    room={{ currentState: { getStateEvents: () => null }, getType: () => undefined } as unknown as Room}
                    kind="post"
                />
            </div>,
        );
        screen.getByText("Menu item").focus();
        await userEvent.keyboard("{Escape}");
        expect(onKeyDown).not.toHaveBeenCalled();
        screen.getByText("Account").focus();
        await userEvent.keyboard("{Escape}");
        expect(onKeyDown).toHaveBeenCalledTimes(1);
    });
});
