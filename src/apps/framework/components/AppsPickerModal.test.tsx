// @vitest-environment happy-dom
// Haven: the Apps menu - filtering its apps, and dragging its corner to resize it.

import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "test-utils-rtl";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import { SettingLevel } from "../../../../element-web/apps/web/src/settings/SettingLevel";
import { AppsPickerModal, draggedWidth, fitWidth, MIN_HEIGHT, MIN_WIDTH } from "./AppsPickerModal";

vi.mock("../registry", () => ({
    getLaunchableApps: () =>
        ["Social", "Fediverse", "Nostr", "Nostr Game"].map((name) => ({
            id: name,
            name,
            Icon: () => <svg />,
            homeAction: `view_${name}`,
            Component: () => null,
        })),
    shownPinnedIds: (ids: string[]) => ids,
}));

describe("AppsPickerModal", () => {
    const onFinished = vi.fn();
    const client = {
        getAccountData: () => undefined,
        on: () => {},
        removeListener: () => {},
        getRoom: () => null,
    } as unknown as MatrixClient;

    beforeEach(() => {
        vi.restoreAllMocks();
        onFinished.mockReset();
        Object.assign(window, { innerWidth: 1600, innerHeight: 1200 });
    });

    const show = (): HTMLInputElement => {
        render(<AppsPickerModal client={client} onFinished={onFinished} left={60} top={60} />);
        return screen.getByRole("textbox", { name: "Search apps" });
    };
    const shown = (): (string | null)[] => screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label"));

    it("filters the apps by name as the user types, starting in the search box", () => {
        const search = show();
        expect(document.activeElement).toBe(search);
        expect(shown()).toEqual(["Social", "Fediverse", "Nostr", "Nostr Game"]);

        fireEvent.change(search, { target: { value: " nOSt" } });
        expect(shown()).toEqual(["Nostr", "Nostr Game"]);

        fireEvent.change(search, { target: { value: "zzz" } });
        expect(shown()).toEqual([]);
        expect(screen.getByRole("status").textContent).toBe("No apps found");
    });

    it("opens the first match on Enter, and nothing without a search", () => {
        const dispatch = vi.spyOn(defaultDispatcher, "dispatch").mockImplementation(() => {});
        const search = show();
        fireEvent.keyDown(search, { key: "Enter" });
        expect(dispatch).not.toHaveBeenCalled();

        fireEvent.change(search, { target: { value: "nostr" } });
        fireEvent.keyDown(search, { key: "Enter" });
        expect(dispatch).toHaveBeenCalledWith({ action: "view_Nostr" }, true);
        expect(onFinished).toHaveBeenCalled();
    });

    it("resizes by its corner in proportion, and remembers the size", () => {
        const setValue = vi.spyOn(SettingsStore, "setValue").mockResolvedValue();
        show();
        const content = document.querySelector<HTMLElement>(".haven_AppsPickerModal_content")!;
        const handle = document.querySelector<HTMLElement>(".haven_AppsPickerModal_resize")!;
        handle.setPointerCapture = vi.fn();
        expect(content.style.width).toBe(`${MIN_WIDTH}px`);

        fireEvent.pointerDown(handle, { button: 0, clientX: 300, clientY: 400 });
        fireEvent.pointerMove(handle, { clientX: 300 + MIN_WIDTH, clientY: 400 + MIN_HEIGHT });
        expect([content.style.width, content.style.height]).toEqual([`${MIN_WIDTH * 2}px`, `${MIN_HEIGHT * 2}px`]);
        expect(setValue).not.toHaveBeenCalled();

        fireEvent.pointerUp(handle);
        expect(setValue).toHaveBeenCalledWith("Haven.appsMenuWidth", null, SettingLevel.DEVICE, MIN_WIDTH * 2);
        fireEvent.pointerMove(handle, { clientX: 0, clientY: 0 });
        expect(content.style.width).toBe(`${MIN_WIDTH * 2}px`);
    });

    it("stays within the window, and never smaller than 3x3", () => {
        expect(fitWidth(0, 60, 60)).toBe(MIN_WIDTH);
        expect(fitWidth(5000, 60, 10)).toBeLessThanOrEqual((1200 * MIN_WIDTH) / MIN_HEIGHT);
        expect(fitWidth(5000, 1200, 10)).toBeLessThan(400);
        expect(draggedWidth(300, 0, 0)).toBe(300);
        expect(draggedWidth(300, -50, -50)).toBeLessThan(300);
    });
});
