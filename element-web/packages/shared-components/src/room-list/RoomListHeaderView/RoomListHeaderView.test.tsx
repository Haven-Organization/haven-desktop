/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { render } from "@test-utils";
import { describe, it, expect } from "vitest";
import React from "react";

import {
    Default,
    NoSpaceMenu,
    CollapseSections,
    ExpandSections,
    SpaceSwitcher,
    NoComposeMenu,
} from "./RoomListHeaderView.stories";

describe("RoomListHeaderView", () => {
    it("renders the default state", () => {
        const { container } = render(<Default.Component />);
        expect(container).toMatchSnapshot();
    });

    it("renders without space menu", () => {
        const { container } = render(<NoSpaceMenu.Component />);
        expect(container).toMatchSnapshot();
    });

    it("renders collapse button", () => {
        const { container } = render(<CollapseSections.Component />);
        expect(container).toMatchSnapshot();
    });

    it("renders expand button", () => {
        const { container } = render(<ExpandSections.Component />);
        expect(container).toMatchSnapshot();
    });

    it("renders the start chat button only when the user can start a chat", () => {
        const { getByRole, queryByRole, rerender } = render(<NoComposeMenu.Component />);
        expect(getByRole("button", { name: "Start chat" })).toBeInTheDocument();

        rerender(<NoComposeMenu.Component canStartChat={false} />);
        expect(queryByRole("button", { name: "Start chat" })).not.toBeInTheDocument();
        // Nothing can be created, so the compose menu is not rendered either
        expect(queryByRole("button", { name: "New" })).not.toBeInTheDocument();
    });

    it("should bind the collapse all sections action", () => {
        const { getByRole } = render(<CollapseSections.Component />);
        const collapseButton = getByRole("button", { name: "Collapse all sections" });
        collapseButton.click();
        expect(CollapseSections.composed.args?.collapseOrExpandSections).toHaveBeenCalled();
    });

    it("renders the title as a space switcher when the spaces bar is hidden", () => {
        const { container, getByRole } = render(<SpaceSwitcher.Component />);
        expect(container).toMatchSnapshot();
        // The title (still an <h1>, for the same heading semantics as the plain-text form) is now
        // wrapped in a clickable button that opens the space-switcher menu.
        expect(getByRole("button", { name: "Switch space" })).toHaveTextContent("Rooms");
    });
});
