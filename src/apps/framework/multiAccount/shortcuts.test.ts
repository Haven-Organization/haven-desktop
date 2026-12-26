// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

let labOn = true;
vi.mock("../../../../element-web/apps/web/src/settings/SettingsStore", () => ({
    default: { getValue: () => labOn, watchSetting: () => "", unwatchSetting: () => {} },
}));

// The real command list loads the whole app; these are names from it.
vi.mock("../../../../element-web/apps/web/src/slash-commands/SlashCommands", () => ({
    CommandMap: new Map(["me", "shrug", "join", "j"].map((name) => [name, {}])),
}));

import EditorModel from "../../../../element-web/apps/web/src/editor/model";
import { CommandPartCreator } from "../../../../element-web/apps/web/src/editor/parts";
import { textSerialize } from "../../../../element-web/apps/web/src/editor/serialize";
import { matchShortcut, normalizeShortcut, shortcutIn, shortcutProblem, stripShortcut } from "./shortcuts";
import { getSenderFor, sendAs } from "./sendAs";

const Q = "@q:example.org";
const OTHER = "@other:example.org";
const partCreator = new CommandPartCreator({} as Room, {} as MatrixClient, null);

function setAccounts(): void {
    localStorage.setItem(
        "haven_accounts",
        JSON.stringify([
            { userId: "@primary:example.org", dbPrefix: "" },
            { userId: Q, dbPrefix: "haven-1", shortcut: "q" },
            { userId: OTHER, dbPrefix: "haven-2" },
        ]),
    );
}

beforeEach(() => {
    labOn = true;
    setAccounts();
});

describe("shortcutProblem", () => {
    it("accepts a free name", () => {
        expect(shortcutProblem("work", OTHER)).toBeUndefined();
        // An account keeps its own shortcut.
        expect(shortcutProblem("q", Q)).toBeUndefined();
    });

    it("refuses the name of a slash command, even one that's off here", () => {
        expect(shortcutProblem("me", OTHER)).toBe("/me is already a command.");
        expect(shortcutProblem("shrug", OTHER)).toBe("/shrug is already a command.");
        expect(shortcutProblem("j", OTHER)).toBe("/j is already a command.");
    });

    it("refuses another account's shortcut, and spaces or slashes", () => {
        expect(shortcutProblem("q", OTHER)).toBe(`/q is already the shortcut for ${Q}.`);
        expect(shortcutProblem("a b", OTHER)).toMatch(/no spaces/);
        expect(shortcutProblem("a/b", OTHER)).toMatch(/no spaces/);
        expect(shortcutProblem("", OTHER)).toMatch(/no spaces/);
    });

    it("stores shortcuts without the slash, in lower case", () => {
        expect(normalizeShortcut(" /Work ")).toBe("work");
    });
});

describe("matchShortcut", () => {
    it("finds the account a message's shortcut belongs to", () => {
        expect(matchShortcut("/q Hello")).toEqual({ account: expect.objectContaining({ userId: Q }), prefix: "/q " });
        expect(matchShortcut("/Q Hello")?.account.userId).toBe(Q);
        expect(matchShortcut("/q")?.account.userId).toBe(Q);
    });

    it("ignores other text, commands, and everything with the lab off", () => {
        expect(matchShortcut("/qq Hello")).toBeUndefined();
        expect(matchShortcut("q Hello")).toBeUndefined();
        expect(matchShortcut("//q Hello")).toBeUndefined();
        expect(matchShortcut("/me waves")).toBeUndefined();
        labOn = false;
        expect(matchShortcut("/q Hello")).toBeUndefined();
    });

    it("lets a command added later win over a shortcut with its name", () => {
        localStorage.setItem("haven_accounts", JSON.stringify([{ userId: Q, dbPrefix: "", shortcut: "shrug" }]));
        expect(matchShortcut("/shrug Hello")).toBeUndefined();
    });
});

describe("stripShortcut", () => {
    it("removes the shortcut from a plain message", () => {
        const model = new EditorModel([partCreator.plain("/q Hello world")], partCreator);
        const match = shortcutIn(model)!;
        expect(match.account.userId).toBe(Q);
        expect(textSerialize(stripShortcut(model, match))).toBe("Hello world");
        // The composer's own model is left alone.
        expect(textSerialize(model)).toBe("/q Hello world");
    });

    it("removes a shortcut typed as a command part, and the space after it", () => {
        const model = new EditorModel([partCreator.command("/q"), partCreator.plain(" Hello")], partCreator);
        const match = shortcutIn(model)!;
        expect(textSerialize(stripShortcut(model, match))).toBe("Hello");
    });

    it("leaves nothing to send for the shortcut alone", () => {
        const model = new EditorModel([partCreator.plain("/q ")], partCreator);
        expect(stripShortcut(model, shortcutIn(model)!).isEmpty).toBe(true);
    });
});

describe("sendAs", () => {
    it("has every send in the room go out as the account while it's called, and not after", () => {
        const primary = {
            getUserId: () => "@primary:example.org",
            getSafeUserId: () => "@primary:example.org",
            getAccountData: () => undefined,
            store: { getRoom: () => null },
            getRoom: () => null,
        } as unknown as MatrixClient;
        const during = sendAs("!room:example.org", Q, () =>
            getSenderFor(primary, "!room:example.org", "sendMessage", [null, { body: "Hello" }]),
        );
        expect(during).toBe(Q);
        expect(getSenderFor(primary, "!room:example.org", "sendMessage", [null, { body: "Hello" }])).toBe(
            "@primary:example.org",
        );
        // Other rooms aren't affected.
        sendAs("!room:example.org", Q, () =>
            expect(getSenderFor(primary, "!other:example.org", "sendMessage", [null, {}])).toBe("@primary:example.org"),
        );
    });
});
