// @vitest-environment happy-dom
/*
 * The composer's account button opens its menu, with accounts that can't send in the room greyed out.
 */

import React from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@vector-im/compound-web";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

const accountData: { content?: Record<string, string> } = {};
const client = {
    getUserId: () => "@primary:example.org",
    getSafeUserId: () => "@primary:example.org",
    getAccountData: () => (accountData.content ? { getContent: () => accountData.content } : undefined),
    setAccountData: vi.fn(
        async (_type: string, content: Record<string, string>) => void (accountData.content = content),
    ),
    mxcUrlToHttp: () => null,
    store: { getRoom: () => ({ getMyMembership: () => "join" }) },
    getRoom: () => ({
        getMember: (userId: string) => (userId === "@other:example.org" ? { membership: "join" } : null),
    }),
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
        { userId: "@other:example.org", dbPrefix: "haven-3", displayName: "Other", secondaryEnabled: true },
    ],
}));

import { fitUserId } from "./FittedUserId";
import { OtherAccountLink } from "./OtherAccountLink";
import { SendAsButton, type SendAsMenuHandle } from "./SendAsButton";
import { shortUserId } from "./AccountsMenuItem";

describe("SendAsButton", () => {
    // An open menu blocks the page behind it, and stays open as the test ends.
    afterEach(() => {
        cleanup();
        document.body.style.removeProperty("pointer-events");
    });

    it("opens its menu, greying out an account with Secondary Sync off and saying why on hover", async () => {
        localStorage.setItem(
            "haven_accounts",
            JSON.stringify([{ userId: "@off:example.org", dbPrefix: "haven-2", secondaryEnabled: false }]),
        );
        render(
            <TooltipProvider>
                <SendAsButton room={{ roomId: "!room:example.org" } as Room} canSend={() => true} />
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

    it("picks from all the accounts, without a room", async () => {
        const onChoose = vi.fn();
        render(
            <TooltipProvider>
                <SendAsButton value="@other:example.org" onChoose={onChoose} />
            </TooltipProvider>,
        );
        await userEvent.click(screen.getByRole("button", { name: "Sending as @other:example.org" }));
        const off = await screen.findByRole("menuitemradio", { name: /Off/ });
        expect(off.getAttribute("aria-disabled")).not.toBe("true");
        await userEvent.click(off);
        expect(onChoose).toHaveBeenCalledWith("@off:example.org");
        expect(client.setAccountData).not.toHaveBeenCalled();
    });

    describe("where only another account may send", () => {
        const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());

        function Composer({ senders }: { senders: string[] }): React.JSX.Element {
            const room = { roomId: "!a:example.org" } as Room;
            const menuRef = React.useRef<SendAsMenuHandle>(null);
            const canSend = (userId: string): boolean => senders.includes(userId);
            return (
                <TooltipProvider>
                    <form onSubmit={onSubmit}>
                        <SendAsButton room={room} canSend={canSend} menuRef={menuRef} />
                        <OtherAccountLink room={room} canSend={canSend} menuRef={menuRef}>
                            You can't
                        </OtherAccountLink>
                    </form>
                </TooltipProvider>
            );
        }

        beforeEach(() => {
            accountData.content = undefined;
            localStorage.setItem(
                "haven_accounts",
                JSON.stringify([{ userId: "@other:example.org", dbPrefix: "haven-3", secondaryEnabled: true }]),
            );
        });

        it("links to the menu, where choosing the other is remembered", async () => {
            render(<Composer senders={["@other:example.org"]} />);
            expect(screen.getByRole("button", { name: "Sending as @primary:example.org" })).toBeTruthy();
            await userEvent.click(screen.getByRole("button", { name: "Another account can send in this room" }));
            await userEvent.click(await screen.findByRole("menuitemradio", { name: /Other/ }));
            expect(accountData.content).toEqual({ "!a:example.org": "@other:example.org" });
            expect(onSubmit).not.toHaveBeenCalled();
        });

        it("can go back to the primary, though it may not send", async () => {
            accountData.content = { "!a:example.org": "@other:example.org" };
            render(<Composer senders={["@other:example.org"]} />);
            await userEvent.click(screen.getByRole("button", { name: "Sending as @other:example.org" }));
            const primary = await screen.findByRole("menuitemradio", { name: /Primary/ });
            expect(primary.getAttribute("aria-disabled")).not.toBe("true");
            await userEvent.click(primary);
            expect(accountData.content).toEqual({});
        });

        it("only says you can't when no account may", () => {
            render(<Composer senders={[]} />);
            expect(screen.queryByRole("button", { name: /Another account/ })).toBeNull();
            expect(screen.getByText("You can't")).toBeTruthy();
        });
    });
});

describe("fitUserId", () => {
    const within = (max: number) => (text: string) => text.length <= max;
    const ID = "@a_long_localpart:homeserver.example.org";

    it("leaves an ID that fits alone", () => {
        expect(fitUserId(ID, within(100))).toBe(ID);
    });

    it("shortens the localpart first, then the server", () => {
        expect(fitUserId(ID, within(34))).toMatch(/^@a_.*….*rt:homeserver\.example\.org$/);
        const both = fitUserId(ID, within(24));
        expect(both.length).toBeLessThanOrEqual(24);
        expect(both).toMatch(/^@a.*….*t:h.*….*g$/);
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
