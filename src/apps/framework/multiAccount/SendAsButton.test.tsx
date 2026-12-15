// @vitest-environment happy-dom
/*
 * The composer's account button opens its menu, with accounts that can't send in the room greyed out.
 */

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@vector-im/compound-web";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

const client = {
    getUserId: () => "@primary:example.org",
    getSafeUserId: () => "@primary:example.org",
    getAccountData: () => undefined,
    mxcUrlToHttp: () => null,
    store: { getRoom: () => ({ getMyMembership: () => "join" }) },
    getRoom: () => ({ getMember: () => null }),
} as unknown as MatrixClient;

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
        { userId: "@off:example.org", dbPrefix: "haven-2", displayName: "Off" },
    ],
}));

import { SendAsButton } from "./SendAsButton";
import { shortUserId } from "./AccountsMenuItem";

describe("SendAsButton", () => {
    it("opens its menu, greying out an account with Secondary Sync off and saying why on hover", async () => {
        localStorage.setItem(
            "haven_accounts",
            JSON.stringify([{ userId: "@off:example.org", dbPrefix: "haven-2", secondaryEnabled: false }]),
        );
        render(
            <TooltipProvider>
                <SendAsButton room={{ roomId: "!room:example.org" } as Room} />
            </TooltipProvider>,
        );
        await userEvent.click(screen.getByRole("button", { name: "Sending as @primary:example.org" }));
        const primary = await screen.findByRole("menuitemradio", { name: /Primary/ });
        expect(primary.getAttribute("aria-checked")).toBe("true");
        const off = screen.getByRole("menuitemradio", { name: /Off/ });
        expect(off.getAttribute("aria-disabled")).toBe("true");
        expect(off.textContent).toContain("example.org");
        await userEvent.hover(off);
        expect((await screen.findByRole("tooltip")).textContent).toBe("Secondary Sync is off for @off:example.org");
    });
});

describe("shortUserId", () => {
    it("leaves a short user ID alone", () => {
        expect(shortUserId("@q:haven.software")).toBe("@q:haven.software");
    });

    it("takes the middle out of a long localpart and a long server separately", () => {
        expect(shortUserId("@fedi_nitrodubs_poa.st:glowers.club")).toBe("@fedi_nitr…s_poa.st:glowers.club");
        expect(shortUserId("@q:a-very-long-homeserver-name.example.org")).toBe("@q:a-very-lon…ample.org");
    });
});
