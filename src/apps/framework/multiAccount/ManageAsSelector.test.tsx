// @vitest-environment happy-dom
/*
 * Room Settings' account selector shows only when more than one of the user's accounts is in the
 * room, lists those accounts, and reports the one chosen.
 */

import React from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

const client = {
    getUserId: () => "@primary:example.org",
    getSafeUserId: () => "@primary:example.org",
    mxcUrlToHttp: () => null,
} as unknown as MatrixClient;

const inRoom: { ids: string[] } = { ids: [] };

vi.mock("../../../../element-web/apps/web/src/contexts/MatrixClientContext", () => ({
    useMatrixClientContext: () => client,
}));
vi.mock("../../../../element-web/apps/web/src/hooks/useSettings", () => ({ useSettingValue: () => true }));
vi.mock("../../../../element-web/apps/web/src/settings/SettingsStore", () => ({
    default: { getValue: () => true, watchSetting: () => "", unwatchSetting: () => {} },
}));
vi.mock("../../../../element-web/apps/web/src/components/views/avatars/BaseAvatar", () => ({
    default: ({ name }: { name: string }) => <span>{name}</span>,
}));
vi.mock("./useAccounts", () => ({
    useAccounts: () => [
        { userId: "@primary:example.org", dbPrefix: "", displayName: "Primary" },
        { userId: "@other:example.org", dbPrefix: "haven-2", displayName: "Other", secondaryEnabled: true },
        { userId: "@away:example.org", dbPrefix: "haven-3", displayName: "Away", secondaryEnabled: true },
    ],
}));
vi.mock("./sendAs", async (original) => ({
    ...(await original<object>()),
    accountsInRoom: () => inRoom.ids,
    refreshJoinedRooms: async () => {},
}));

import { ManageAsSelector } from "./ManageAsSelector";

const room = { roomId: "!room:example.org" } as Room;

describe("ManageAsSelector", () => {
    // An open menu blocks the page behind it, and stays open as the test ends.
    afterEach(() => {
        cleanup();
        document.body.style.removeProperty("pointer-events");
    });

    it("isn't shown when only one of the user's accounts is in the room", () => {
        inRoom.ids = ["@primary:example.org"];
        const { container } = render(<ManageAsSelector room={room} value="@primary:example.org" onChange={() => {}} />);
        expect(container.innerHTML).toBe("");
    });

    it("lists the accounts in the room, and reports the one chosen", async () => {
        inRoom.ids = ["@primary:example.org", "@other:example.org"];
        const onChange = vi.fn();
        render(<ManageAsSelector room={room} value="@primary:example.org" onChange={onChange} />);
        await userEvent.click(screen.getByRole("button", { name: "Managing as @primary:example.org" }));
        const items = await screen.findAllByRole("menuitemradio");
        expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual(["true", "false"]);
        expect(screen.queryByRole("menuitemradio", { name: /Away/ })).toBeNull();
        await userEvent.click(screen.getByRole("menuitemradio", { name: /Other/ }));
        expect(onChange).toHaveBeenCalledWith("@other:example.org");
    });
});
