// @vitest-environment happy-dom
// Haven: the "software.haven.create_profile" widget action.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ClientWidgetApi, type IWidgetApiRequest } from "matrix-widget-api";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

const openCreateProfileDialog = vi.fn();
vi.mock("../../social/utils/createSocialRoom", () => ({ openCreateProfileDialog }));

import { CREATE_PROFILE_ACTION, hookCreateProfile } from "./widgetMessagingHooks";

describe("hookCreateProfile", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    function hook(): { ask: () => CustomEvent<IWidgetApiRequest>; reply: ReturnType<typeof vi.fn> } {
        const listeners = new Map<string, (ev: CustomEvent<IWidgetApiRequest>) => void>();
        const reply = vi.fn();
        const widgetApi = {
            on: (name: string, fn: (ev: CustomEvent<IWidgetApiRequest>) => void) => listeners.set(name, fn),
            transport: { reply },
        } as unknown as ClientWidgetApi;
        hookCreateProfile({} as MatrixClient, widgetApi);
        return {
            reply,
            ask: () => {
                const ev = new CustomEvent<IWidgetApiRequest>(`action:${CREATE_PROFILE_ACTION}`, {
                    detail: { action: CREATE_PROFILE_ACTION, data: {} } as unknown as IWidgetApiRequest,
                    cancelable: true,
                });
                listeners.get(`action:${CREATE_PROFILE_ACTION}`)!(ev);
                return ev;
            },
        };
    }

    it("opens Create Profile and answers once it's open, not when the user is done", async () => {
        let finish!: (roomId: string | null) => void;
        openCreateProfileDialog.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        const { ask, reply } = hook();
        const ev = ask();
        expect(ev.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(reply).toHaveBeenCalledWith(ev.detail, {}));
        expect(openCreateProfileDialog).toHaveBeenCalledTimes(1);
        // The user makes the room; nothing more goes to the widget.
        finish("!profile:example.org");
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(reply).toHaveBeenCalledTimes(1);
    });

    it("doesn't open a second dialog while one is open", async () => {
        let finish!: (roomId: string | null) => void;
        openCreateProfileDialog.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        const { ask, reply } = hook();
        ask();
        await vi.waitFor(() => expect(reply).toHaveBeenCalledTimes(1));
        ask();
        expect(reply).toHaveBeenCalledTimes(2);
        expect(openCreateProfileDialog).toHaveBeenCalledTimes(1);

        finish(null);
        await vi.waitFor(() => {
            ask();
            expect(openCreateProfileDialog).toHaveBeenCalledTimes(2);
        });
    });

    it("answers with an error when the dialog can't open", async () => {
        openCreateProfileDialog.mockImplementation(() => {
            throw new Error("no");
        });
        const { ask, reply } = hook();
        const ev = ask();
        await vi.waitFor(() =>
            expect(reply).toHaveBeenCalledWith(ev.detail, { error: { message: "Couldn't open Create Profile" } }),
        );
    });
});
