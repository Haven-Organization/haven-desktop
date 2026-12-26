/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render } from "test-utils-rtl";
import { mkStubRoom, stubClient, TestSDKContext } from "test-utils";

import Stickerpicker, { type WidgetSticker } from "./Stickerpicker";
import { SDKContext } from "../../../contexts/SDKContext";
import dis from "../../../dispatcher/dispatcher";

// Haven: a Social composer's picker takes the sticker picked in it, to post it, instead of the room
// view sending it to its own room.
describe("<Stickerpicker /> onSticker", () => {
    const sticker: WidgetSticker = { name: "cat", description: "A cat", content: { url: "mxc://example.org/cat" } };

    function setup(onSticker?: (sticker: WidgetSticker) => void): (open: boolean) => void {
        const client = stubClient();
        const room = mkStubRoom("!room:example.org", "Room", client);
        const context = new TestSDKContext();
        const picker = (open: boolean): React.JSX.Element => (
            <SDKContext.Provider value={context}>
                <Stickerpicker
                    room={room}
                    isStickerPickerOpen={open}
                    setStickerPickerOpen={vi.fn()}
                    onSticker={onSticker}
                />
            </SDKContext.Provider>
        );
        const { rerender } = render(picker(false));
        return (open) => rerender(picker(open));
    }

    it("takes the sticker picked while it was the picker opened last", () => {
        const onSticker = vi.fn();
        const setOpen = setup(onSticker);
        setOpen(true);
        expect(Stickerpicker.takesSticker()).toBe(true);

        dis.dispatch({ action: "post_sticker_message", data: sticker }, true);
        expect(onSticker).toHaveBeenCalledWith(sticker);
    });

    it("leaves it to the room view once a picker without onSticker opens", () => {
        const onSticker = vi.fn();
        setup(onSticker)(true);
        setup()(true);
        expect(Stickerpicker.takesSticker()).toBe(false);

        dis.dispatch({ action: "post_sticker_message", data: sticker }, true);
        expect(onSticker).not.toHaveBeenCalled();
    });
});
