// @vitest-environment happy-dom
// Haven: MSC4441 profile notes, the user's own note on someone in their profile.
import { EventEmitter } from "events";
import React from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@vector-im/compound-web";
import { ClientEvent, type MatrixClient, MatrixEvent } from "matrix-js-sdk/src/matrix";

import MatrixClientContext from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { ProfileNoteSection } from "./ProfileNoteSection";
import { getProfileNote, PROFILE_ANNOTATIONS_TYPE, setProfileNote, textOf } from "./profileNotes";

/** A client whose account data writes echo straight back, as the homeserver's would. */
function makeClient(initial: Record<string, object> = {}): MatrixClient & { setAccountData: ReturnType<typeof vi.fn> } {
    const emitter = new EventEmitter();
    const accountData = new Map<string, MatrixEvent>();
    const echo = (type: string, content: object): void => {
        const ev = new MatrixEvent({ type, content });
        accountData.set(type, ev);
        emitter.emit(ClientEvent.AccountData, ev);
    };
    for (const [type, content] of Object.entries(initial)) echo(type, content);
    return Object.assign(emitter, {
        getUserId: () => "@me:example.org",
        getAccountData: (type: string) => accountData.get(type),
        setAccountData: vi.fn(async (type: string, content: object) => {
            echo(type, content);
            return {};
        }),
    }) as unknown as MatrixClient & { setAccountData: ReturnType<typeof vi.fn> };
}

function renderSection(client: MatrixClient, userId = "@bob:example.org"): void {
    render(
        <TooltipProvider>
            <MatrixClientContext.Provider value={client}>
                <ProfileNoteSection userId={userId} />
            </MatrixClientContext.Provider>
        </TooltipProvider>,
    );
}

describe("profile notes", () => {
    it("reads a note's plain text, or its HTML as text", () => {
        expect(textOf([{ body: "<i>Hi</i>", mimetype: "text/html" }, { body: "Hi" }])).toBe("Hi");
        expect(textOf([{ body: "one<br>two", mimetype: "text/html" }])).toBe("one\ntwo");
        expect(textOf("nope")).toBeUndefined();
    });

    it("saves a note, keeping everything else in the annotations", async () => {
        const client = makeClient({
            [PROFILE_ANNOTATIONS_TYPE]: {
                "@bob:example.org": { "m.text": [{ body: "old" }], "x.other": 1 },
                "@carol:example.org": { "m.text": [{ body: "Carol" }] },
            },
        });
        await setProfileNote(client, "@bob:example.org", "line one\nline two\n");
        expect(client.setAccountData).toHaveBeenCalledWith(PROFILE_ANNOTATIONS_TYPE, {
            "@bob:example.org": { "m.text": [{ body: "line one\nline two" }], "x.other": 1 },
            "@carol:example.org": { "m.text": [{ body: "Carol" }] },
        });
        expect(getProfileNote(client, "@bob:example.org")).toBe("line one\nline two");
    });

    it("removes a note that's saved blank, and the user's entry once it's empty", async () => {
        const client = makeClient({
            [PROFILE_ANNOTATIONS_TYPE]: { "@bob:example.org": { "m.text": [{ body: "old" }] } },
        });
        await setProfileNote(client, "@bob:example.org", "  ");
        expect(client.setAccountData).toHaveBeenCalledWith(PROFILE_ANNOTATIONS_TYPE, {});
        expect(getProfileNote(client, "@bob:example.org")).toBeUndefined();
    });

    it("reads notes stored under the stable type when there are none under the unstable one", () => {
        const client = makeClient({ "m.profile_annotations": { "@bob:example.org": { "m.text": [{ body: "hi" }] } } });
        expect(getProfileNote(client, "@bob:example.org")).toBe("hi");
    });
});

describe("<ProfileNoteSection />", () => {
    afterEach(cleanup);

    it("offers to add a note, and saves a multi-line one with Ctrl+Enter", async () => {
        const client = makeClient();
        renderSection(client);

        await userEvent.click(screen.getByRole("button", { name: "Add Note..." }));
        const input = screen.getByRole("textbox", { name: "Note" });
        expect(document.activeElement).toBe(input);
        // No buttons until something's typed
        expect(screen.queryByRole("button", { name: "Save note" })).toBeNull();

        await userEvent.type(input, "first{Enter}second");
        expect((input as HTMLTextAreaElement).value).toBe("first\nsecond");
        expect(screen.getByRole("button", { name: "Save note" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();

        await userEvent.keyboard("{Control>}{Enter}{/Control}");
        await waitFor(() => expect(screen.getByTitle("Edit note")).toBeTruthy());
        expect(screen.getByTitle("Edit note").textContent).toBe("first\nsecond");
        expect(client.setAccountData).toHaveBeenCalledWith(PROFILE_ANNOTATIONS_TYPE, {
            "@bob:example.org": { "m.text": [{ body: "first\nsecond" }] },
        });
    });

    it("shows the note, and cancelling an edit leaves it as it was", async () => {
        const client = makeClient({
            [PROFILE_ANNOTATIONS_TYPE]: { "@bob:example.org": { "m.text": [{ body: "met at the meetup" }] } },
        });
        renderSection(client);

        await userEvent.click(screen.getByTitle("Edit note"));
        const input = screen.getByRole("textbox", { name: "Note" });
        expect((input as HTMLTextAreaElement).value).toBe("met at the meetup");
        await userEvent.type(input, " again");
        await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

        expect(screen.getByTitle("Edit note").textContent).toBe("met at the meetup");
        expect(client.setAccountData).not.toHaveBeenCalled();
    });

    it("saves with the check button", async () => {
        const client = makeClient();
        renderSection(client);
        await userEvent.click(screen.getByRole("button", { name: "Add Note..." }));
        await userEvent.type(screen.getByRole("textbox", { name: "Note" }), "hello");
        await userEvent.click(screen.getByRole("button", { name: "Save note" }));
        await waitFor(() => expect(getProfileNote(client, "@bob:example.org")).toBe("hello"));
    });
});
