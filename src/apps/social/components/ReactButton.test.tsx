/*
 * Social Overlay - ReactButton and LikeButton tests
 *
 * The picker opens from its own React button, right of Like, as on Haven Android. In a room the
 * user isn't in, the button explains why instead, as stock ReactionPicker.onChoose sends its
 * reaction with no error this button could catch - see SocialEventTile.tsx's
 * showActionRequiresFollowModal.
 */

// @vitest-environment happy-dom

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "test-utils-rtl";
import { mkEvent } from "test-utils";

import { LikeButton } from "./LikeButton";
import { ReactButton } from "./ReactButton";

vi.mock("../../../../element-web/apps/web/src/components/views/emojipicker/ReactionPicker", () => ({
    default: () => <div data-testid="real-reaction-picker" />,
}));

const event = mkEvent({
    event: true,
    type: "m.room.message",
    room: "!room:example.org",
    user: "@other:example.org",
    content: { body: "the post" },
});

describe("ReactButton", () => {
    it("opens the real picker when clicked", () => {
        render(<ReactButton event={event} canReact />);
        expect(screen.queryByTestId("real-reaction-picker")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "React" }));
        expect(screen.getByTestId("real-reaction-picker")).toBeInTheDocument();
    });

    it("calls onBlocked instead of opening the picker when it can't react", () => {
        const onBlocked = vi.fn();
        render(<ReactButton event={event} canReact={false} onBlocked={onBlocked} />);
        fireEvent.click(screen.getByRole("button", { name: "React" }));
        expect(onBlocked).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId("real-reaction-picker")).toBeNull();
    });
});

describe("LikeButton", () => {
    it("likes when clicked, and no longer opens a picker on hover", () => {
        const onLike = vi.fn();
        render(<LikeButton isLiked={false} count={3} onLike={onLike} />);
        const button = screen.getByRole("button", { name: "Like" });
        fireEvent.mouseEnter(button);
        expect(screen.queryByTestId("real-reaction-picker")).toBeNull();
        fireEvent.click(button);
        expect(onLike).toHaveBeenCalledTimes(1);
        expect(button).toHaveTextContent("3");
    });
});
