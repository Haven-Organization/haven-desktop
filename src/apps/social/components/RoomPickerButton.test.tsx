// @vitest-environment happy-dom
// The "Post to" button: what it calls the room, and what it makes of the picker closing.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

const modal = vi.hoisted(() => ({ result: undefined as unknown }));
vi.mock("../../../../element-web/apps/web/src/Modal", () => ({
    default: { createDialog: () => ({ finished: Promise.resolve([modal.result]) }) },
}));
vi.mock("../../../../element-web/apps/web/src/components/views/avatars/RoomAvatar", () => ({ default: () => null }));
vi.mock("./RoomPickerModal", () => ({ RoomPickerModal: () => null }));

import { RoomPickerButton } from "./RoomPickerButton";

const client = { getUserId: () => "@me:example.org" } as unknown as MatrixClient;
const room = { roomId: "!r:example.org", name: "Some room" } as Room;

describe("RoomPickerButton", () => {
    afterEach(cleanup);

    const show = (account: string, isProfile: boolean, onChange = vi.fn()): typeof onChange => {
        render(
            <RoomPickerButton
                client={client}
                account={account}
                room={room}
                isProfile={isProfile}
                onChange={onChange}
            />,
        );
        return onChange;
    };

    it("names the room, except for your primary account's own profile", () => {
        show("@me:example.org", true);
        expect(screen.getByText("Your Profile")).toBeTruthy();
        cleanup();
        show("@other:example.org", true);
        expect(screen.getByText("Some room")).toBeTruthy();
    });

    it("takes a room picked, but not the click that dismissed an error", async () => {
        const onChange = show("@me:example.org", true);
        modal.result = new MouseEvent("click");
        fireEvent.click(screen.getByRole("button"));
        await Promise.resolve();
        await Promise.resolve();
        expect(onChange).not.toHaveBeenCalled();
        modal.result = "!picked:example.org";
        fireEvent.click(screen.getByRole("button"));
        await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith("!picked:example.org"));
    });
});
