// @vitest-environment happy-dom

import React from "react";
import { act, render } from "test-utils-rtl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type MatrixClient, type MatrixEvent, type Room, RoomEvent } from "matrix-js-sdk/src/matrix";
import { EventEmitter } from "events";

import { clearRoomNotification } from "../../../../element-web/apps/web/src/utils/notifications";
import { doesRoomHaveUnreadMessages } from "../../../../element-web/apps/web/src/Unread";
import { SDKContext, type SDKContextClass } from "../../../../element-web/apps/web/src/contexts/SDKContext";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { resolveAndOpenPost } from "../components/SocialEventTile";
import { peekPendingFocusEvent, setPendingFocusEvent } from "../utils/pendingFocusEvent";
import { SocialRoomPage } from "./SocialRoomPage";
import { SocialRoomView } from "./SocialRoomView";
import { markPostsRead } from "../utils/markPostsRead";
import { registerAttachmentDropTarget } from "../utils/activeAttachmentTarget";

const client = Object.assign(new EventEmitter(), { getUserId: () => "@me:example.org" });

vi.mock("../../../../element-web/apps/web/src/contexts/MatrixClientContext", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useMatrixClientContext: () => client,
}));
vi.mock("../../../../element-web/apps/web/src/utils/notifications", () => ({
    clearRoomNotification: vi.fn(async () => ({})),
    getMarkedUnreadState: vi.fn(() => false),
}));
vi.mock("../../../../element-web/apps/web/src/Unread", () => ({
    doesRoomHaveUnreadMessages: vi.fn(() => true),
}));
vi.mock("./SocialRoomView", () => ({ SocialRoomView: vi.fn(() => <div />) }));
vi.mock("../components/SocialEventTile", () => ({ resolveAndOpenPost: vi.fn() }));
vi.mock("../utils/markPostsRead", () => ({ markPostsRead: vi.fn(async () => {}) }));

describe("SocialRoomPage", () => {
    const room = { roomId: "!room:example.org" } as Room;
    const rightPanelStore = Object.assign(new EventEmitter(), {
        isOpenForRoom: () => false,
        currentCardForRoom: () => ({ phase: null }),
    });
    const page = (focusEventId?: string): React.JSX.Element => (
        <SDKContext.Provider value={{ rightPanelStore } as unknown as SDKContextClass}>
            <SocialRoomPage room={room} focusEventId={focusEventId} />
        </SDKContext.Provider>
    );

    beforeEach(() => {
        vi.useFakeTimers();
        vi.spyOn(document, "hasFocus").mockReturnValue(true);
        vi.mocked(clearRoomNotification).mockClear();
        vi.mocked(markPostsRead).mockClear();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("marks the posts read when it opens, and as messages arrive", () => {
        render(page());
        act(() => vi.advanceTimersByTime(600));
        expect(markPostsRead).toHaveBeenCalledWith(room, client as unknown as MatrixClient);
        expect(doesRoomHaveUnreadMessages).toHaveBeenLastCalledWith(room, false);

        act(() => {
            client.emit(RoomEvent.Timeline, {}, room, false, false, { liveEvent: true });
            client.emit(RoomEvent.Timeline, {}, { roomId: "!other:example.org" }, false, false, { liveEvent: true });
            vi.advanceTimersByTime(600);
        });
        expect(markPostsRead).toHaveBeenCalledTimes(2);
        expect(clearRoomNotification).not.toHaveBeenCalled();
    });

    it("marks the replies read too on Posts & Replies", () => {
        render(page());
        const onTabChange = vi.mocked(SocialRoomView).mock.lastCall?.[0].onTabChange;
        act(() => onTabChange?.("replies"));
        act(() => vi.advanceTimersByTime(600));
        expect(clearRoomNotification).toHaveBeenCalledWith(room, client as unknown as MatrixClient);
        expect(doesRoomHaveUnreadMessages).toHaveBeenLastCalledWith(room, true);
        expect(markPostsRead).not.toHaveBeenCalled();
    });

    it("leaves a room with nothing unread, or a window that isn't focused, alone", () => {
        vi.mocked(doesRoomHaveUnreadMessages).mockReturnValueOnce(false);
        const { unmount } = render(page());
        act(() => vi.advanceTimersByTime(600));
        unmount();

        vi.mocked(document.hasFocus).mockReturnValue(false);
        render(page());
        act(() => vi.advanceTimersByTime(600));
        expect(clearRoomNotification).not.toHaveBeenCalled();
        expect(markPostsRead).not.toHaveBeenCalled();
    });

    it("opens the thread of the post it was opened at, and again when that post is picked again", () => {
        const post = { getRoomId: () => room.roomId } as MatrixEvent;
        vi.mocked(resolveAndOpenPost).mockImplementation((_c, _r, _e, _f, onViewThread) => onViewThread(post, room));
        const focusToken = (): number | undefined => vi.mocked(SocialRoomView).mock.lastCall?.[0].focusEventToken;
        setPendingFocusEvent({ getRoomId: () => room.roomId } as MatrixEvent);

        render(page("$post"));
        expect(resolveAndOpenPost).toHaveBeenCalledWith(client, room.roomId, "$post", undefined, expect.any(Function));
        expect(peekPendingFocusEvent()).toBe(post);
        expect(focusToken()).toBe(1);

        act(() => {
            vi.advanceTimersByTime(1500);
            defaultDispatcher.dispatch({ action: Action.ViewRoom, room_id: room.roomId, event_id: "$post" }, true);
        });
        expect(focusToken()).toBe(2);
    });

    it("asks the page to focus its post composer", () => {
        render(page());
        expect(vi.mocked(SocialRoomView).mock.lastCall?.[0].autoFocusComposer).toBe(true);
    });

    // A Social address written from the room view left a history entry that opened the Social app,
    // so Back from the next room showed this profile there instead.
    it("keeps the room's own URL rather than the page's Social one", () => {
        render(page());
        expect(vi.mocked(SocialRoomView).mock.lastCall?.[0].writesUrl).toBe(false);
    });

    it("attaches a file dropped on the window to the page's composer", () => {
        const file = new File(["x"], "a.png", { type: "image/png" });
        const drag = (type: string): void => {
            const event = new Event(type, { cancelable: true });
            Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files: [file] } });
            act(() => void window.dispatchEvent(event));
        };
        const receiveFiles = vi.fn();
        const unregister = registerAttachmentDropTarget({ receiveFiles });
        const { container } = render(page());

        drag("dragenter");
        expect(container.querySelector(".social_DropOverlay")).not.toBeNull();
        drag("drop");
        expect(receiveFiles).toHaveBeenCalledWith([file]);
        expect(container.querySelector(".social_DropOverlay")).toBeNull();

        // No overlay where there's no composer to take the file.
        unregister();
        drag("dragenter");
        expect(container.querySelector(".social_DropOverlay")).toBeNull();
    });
});
