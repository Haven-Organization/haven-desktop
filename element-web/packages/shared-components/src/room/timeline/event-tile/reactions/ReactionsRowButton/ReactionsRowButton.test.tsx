/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { fireEvent, render } from "@test-utils";
import React from "react";
import { describe, it, expect, vi } from "vitest";

import { useMockedViewModel } from "../../../../../core/viewmodel";
import { ReactionsRowButtonView } from "./ReactionsRowButtonView";
import { Default, Selected } from "./ReactionsRowButton.stories";

describe("ReactionsRowButton", () => {
    it("renders the default reaction button", () => {
        const { container } = render(<Default.Component />);
        expect(container).toMatchSnapshot();
    });

    it("renders the selected reaction button", () => {
        const { container } = render(<Selected.Component />);
        expect(container).toMatchSnapshot();
    });

    // Haven: regression coverage for the fix moving onContextMenu onto a wrapping <span> - Compound's
    // Tooltip clones its trigger via Floating UI's getReferenceProps, which only forwards a fixed set
    // of known interaction handlers and silently dropped a plain onContextMenu placed on the <button>
    // itself. contextmenu bubbles, so the wrapping span still sees a right-click anywhere on the button.
    it("fires onContextMenu on a right-click, despite the button being wrapped in a Tooltip", () => {
        const onContextMenu = vi.fn();
        function Harness(): React.JSX.Element {
            const tooltipVm = useMockedViewModel({ formattedSenders: undefined, caption: undefined }, {});
            const vm = useMockedViewModel(
                { content: "👍", count: 1, isSelected: false, tooltipVm },
                { onClick: vi.fn(), onContextMenu, setHoveredOrFocused: vi.fn() },
            );
            return <ReactionsRowButtonView vm={vm} />;
        }
        const { getByRole } = render(<Harness />);
        fireEvent.contextMenu(getByRole("button"));
        expect(onContextMenu).toHaveBeenCalledTimes(1);
    });

    it("reports hover and focus changes", () => {
        const setHoveredOrFocused = vi.fn();
        const { getByRole } = render(<Default.Component setHoveredOrFocused={setHoveredOrFocused} />);
        const button = getByRole("button");

        fireEvent.mouseEnter(button);
        fireEvent.mouseLeave(button);
        fireEvent.focus(button);
        fireEvent.blur(button);
        expect(setHoveredOrFocused.mock.calls).toEqual([[true], [false], [true], [false]]);
    });
});
