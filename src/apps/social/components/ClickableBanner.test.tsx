// @vitest-environment happy-dom
// A right panel banner opens full size in the image viewer when clicked or activated by keyboard.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const createDialog = vi.hoisted(() => vi.fn());
vi.mock("../../../../element-web/apps/web/src/Modal", () => ({ default: { createDialog } }));
vi.mock("../../../../element-web/apps/web/src/components/views/elements/ImageView", () => ({
    default: () => null,
}));

import ImageView from "../../../../element-web/apps/web/src/components/views/elements/ImageView";
import { ClickableBanner } from "./ClickableBanner";

describe("ClickableBanner", () => {
    afterEach(() => {
        cleanup();
        createDialog.mockReset();
    });

    const show = (): HTMLElement => {
        render(<ClickableBanner src="https://hs.example/banner.png" className="some_Banner" name="Anon" />);
        return screen.getByRole("button", { name: "View banner" });
    };

    it("keeps the given class so sibling selectors still match", () => {
        expect(show().classList.contains("some_Banner")).toBe(true);
    });

    it("opens the banner in the image viewer when clicked", () => {
        fireEvent.click(show());
        expect(createDialog).toHaveBeenCalledWith(
            ImageView,
            { src: "https://hs.example/banner.png", name: "Anon" },
            "mx_Dialog_lightbox",
            undefined,
            true,
        );
    });

    it("opens with Enter or Space, not other keys", () => {
        const banner = show();
        fireEvent.keyDown(banner, { key: "a" });
        expect(createDialog).not.toHaveBeenCalled();
        fireEvent.keyDown(banner, { key: "Enter" });
        fireEvent.keyDown(banner, { key: " " });
        expect(createDialog).toHaveBeenCalledTimes(2);
    });
});
