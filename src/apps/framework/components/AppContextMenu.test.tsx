// @vitest-environment happy-dom

import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "test-utils-rtl";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import Modal from "../../../../element-web/apps/web/src/Modal";
import QuestionDialog from "../../../../element-web/apps/web/src/components/views/dialogs/QuestionDialog";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { APP_PREFERENCES_EVENT_TYPE } from "../appPreferences";
import { type HavenApp } from "../types";
import { AppContextMenu } from "./AppContextMenu";
import { AppsButtonContextMenu } from "./AppsButtonContextMenu";

const app: HavenApp = {
    id: "builtin",
    name: "Builtin",
    Icon: () => <svg />,
    homeAction: "view_builtin",
    Component: () => null,
};

describe("app right-click menus", () => {
    let client: MatrixClient;
    const setAccountData = vi.fn();
    beforeEach(() => {
        vi.restoreAllMocks();
        setAccountData.mockReset().mockResolvedValue({});
        client = {
            getAccountData: () => undefined,
            setAccountData,
            setAccountDataRaw: setAccountData,
            on: () => {},
            removeListener: () => {},
            getRoom: () => null,
        } as unknown as MatrixClient;
    });

    const show = (pinned: boolean): void => {
        render(<AppContextMenu app={app} client={client} pinned={pinned} onFinished={() => {}} left={0} top={0} />);
    };
    const answer = (confirmed: boolean) =>
        vi.spyOn(Modal, "createDialog").mockReturnValue({
            finished: Promise.resolve([confirmed]),
            close: () => {},
        } as unknown as ReturnType<typeof Modal.createDialog>);

    it.each([true, false])("checks the pin's box when pinned: %s", (pinned) => {
        show(pinned);
        const item = screen.getByRole("menuitemcheckbox", { name: "Pin to sidebar" });
        expect(item.getAttribute("aria-checked")).toBe(String(pinned));
        expect(item.querySelector("input")!.checked).toBe(pinned);
    });

    it("opens an app's own settings, and has no Settings item for an app without any", () => {
        const dispatch = vi.spyOn(defaultDispatcher, "dispatch").mockImplementation(() => {});
        show(false);
        expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();

        render(
            <AppContextMenu
                app={{ ...app, SettingsComponent: () => null }}
                client={client}
                pinned={false}
                onFinished={() => {}}
                left={0}
                top={0}
            />,
        );
        fireEvent.click(screen.getByRole("menuitem", { name: "Settings" }));
        expect(dispatch).toHaveBeenCalledWith({
            action: "view_user_settings",
            initialTabId: "USER_APPS_TAB",
            props: { initialAppId: "builtin" },
        });
    });

    it("disables an app that can't be removed, once confirmed", async () => {
        const dialog = answer(true);
        show(false);
        expect(screen.queryByText("Remove from Apps")).toBeNull();
        fireEvent.click(screen.getByRole("menuitem", { name: "Disable App" }));
        expect(dialog).toHaveBeenCalledWith(
            QuestionDialog,
            expect.objectContaining({ description: 'You can re-enable "Builtin" from App Settings.' }),
        );
        await waitFor(() =>
            expect(setAccountData).toHaveBeenCalledWith(
                APP_PREFERENCES_EVENT_TYPE,
                expect.objectContaining({ hidden: ["builtin"] }),
            ),
        );
    });

    it("leaves it enabled when canceled", async () => {
        const dialog = answer(false);
        show(false);
        fireEvent.click(screen.getByRole("menuitem", { name: "Disable App" }));
        await dialog.mock.results[0].value.finished;
        await Promise.resolve();
        expect(setAccountData).not.toHaveBeenCalled();
    });

    it("opens App Settings from the Apps button", () => {
        const dispatch = vi.spyOn(defaultDispatcher, "dispatch").mockImplementation(() => {});
        render(<AppsButtonContextMenu onFinished={() => {}} left={0} top={0} />);
        fireEvent.click(screen.getByRole("menuitem", { name: "App Settings" }));
        expect(dispatch).toHaveBeenCalledWith({ action: "view_user_settings", initialTabId: "USER_APPS_TAB" });
    });
});
