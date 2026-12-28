/*
Copyright 2024 New Vector Ltd.
Copyright 2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { vi, describe, it, expect, beforeEach, afterEach, type Mock, type MockedObject } from "vitest";
import React, { createRef, useImperativeHandle, type RefObject } from "react";
import {
    ConditionKind,
    EventTimeline,
    EventType,
    type IEvent,
    JoinRule,
    type MatrixClient,
    MatrixError,
    MatrixEvent,
    type Thread,
    PushRuleActionName,
    Room,
    RoomEvent,
    RoomMember,
    RoomStateEvent,
    SearchResult,
    User,
} from "matrix-js-sdk/src/matrix";
import { type CryptoApi, CryptoEvent, UserVerificationStatus } from "matrix-js-sdk/src/crypto-api";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { act, cleanup, fireEvent, render, type RenderResult, screen, waitFor, findByRole } from "test-utils-rtl";
import userEvent from "@testing-library/user-event";
import { DEFAULT_PUSH_RULES, makePushRule } from "test-utils/pushRules";
import {
    createTestClient,
    emitPromise,
    filterConsole,
    flushPromises,
    mkEvent,
    mkMessage,
    mkRoomMemberJoinEvent,
    mkThirdPartyInviteEvent,
    mockPlatformPeg,
    setupAsyncStoreWithClient,
    stubClient,
    TestSDKContext,
    unmockPlatformPeg,
    untilDispatch,
} from "test-utils";

import { MatrixClientPeg } from "../../MatrixClientPeg";
import { Action } from "../../dispatcher/actions";
import defaultDispatcher from "../../dispatcher/dispatcher";
import { type ViewRoomPayload } from "../../dispatcher/payloads/ViewRoomPayload";
import { RoomView } from "./RoomView";
import SettingsStore from "../../settings/SettingsStore";
import SdkConfig from "../../SdkConfig";
import { SettingLevel } from "../../settings/SettingLevel";
import DMRoomMap from "../../utils/DMRoomMap";
import { NotificationState } from "../../stores/notifications/NotificationState";
import { RightPanelPhases } from "../../stores/right-panel/RightPanelStorePhases";
import { type LocalRoom, LocalRoomState } from "../../models/LocalRoom";
import { DirectoryMember } from "../../utils/direct-messages";
import { createDmLocalRoom } from "../../utils/dm/createDmLocalRoom";
import { UPDATE_EVENT } from "../../stores/AsyncStore";
import { SDKContext } from "../../contexts/SDKContext";
import { SDKContextClass } from "../../contexts/SDKContextClass";
import { RoomNotificationStateStore } from "../../stores/notifications/RoomNotificationStateStore";
import WidgetUtils from "../../utils/WidgetUtils";
import { WidgetType } from "../../widgets/WidgetType";
import WidgetStore from "../../stores/WidgetStore";
import { type ViewRoomErrorPayload } from "../../dispatcher/payloads/ViewRoomErrorPayload";
import { SearchScope } from "../../Searching";
import { MEGOLM_ENCRYPTION_ALGORITHM } from "../../utils/crypto";
import MatrixClientContext from "../../contexts/MatrixClientContext";
import { type ViewUserPayload } from "../../dispatcher/payloads/ViewUserPayload.ts";
import { CallStore } from "../../stores/CallStore.ts";
import MediaDeviceHandler, { MediaDeviceKindEnum } from "../../MediaDeviceHandler.ts";
import Modal, { type ComponentProps } from "../../Modal.tsx";
import ErrorDialog from "../views/dialogs/ErrorDialog.tsx";
import * as pinnedEventHooks from "../../hooks/usePinnedEvents";
import { TimelineRenderingType } from "../../contexts/RoomContext";
import { ModuleApi } from "../../modules/Api";
import MatrixClientBackedController from "../../settings/controllers/MatrixClientBackedController.ts";
import { type ComposerInsertPayload, ComposerType } from "../../dispatcher/payloads/ComposerInsertPayload.ts";

// Used by group calls
vi.spyOn(MediaDeviceHandler, "getDevices").mockResolvedValue({
    [MediaDeviceKindEnum.AudioInput]: [],
    [MediaDeviceKindEnum.VideoInput]: [],
    [MediaDeviceKindEnum.AudioOutput]: [],
});

// The new timeline panel has its own tests. Here it is a stub that records the props RoomView
// passes it and exposes a handle recording what RoomView asks of it. Only rendered with
// feature_new_timeline on, which only the last describe in this file turns on.
const { newTimelinePanelHandle, newTimelinePanelProps } = vi.hoisted(() => ({
    newTimelinePanelHandle: {
        handleScrollKey: vi.fn(),
        jumpToLiveTimeline: vi.fn(),
        jumpToReadMarker: vi.fn(),
        forgetReadMarker: vi.fn(),
    },
    /** The props the stub was last rendered with. */
    newTimelinePanelProps: { current: {} as Record<string, any> },
}));
import { opensAsSocial, socialPreviewFromSummary } from "../../../../../../src/apps/social/utils/openAsSocial";
vi.mock("../../../../../../src/apps/social/utils/openAsSocial", () => ({
    OPEN_AS_SOCIAL_SETTING: "Social.openRoomsAsSocial",
    opensAsSocial: vi.fn(() => false),
    socialPreviewFromSummary: vi.fn(() => null),
}));
vi.mock("../../../../../../src/apps/social/views/SocialRoomPage", () => ({
    SocialRoomPage: () => <div data-testid="social-room-page" />,
}));
vi.mock("../../../../../../src/apps/social/views/SocialRoomPreviewPage", () => ({
    SocialRoomPreviewPage: ({ roomId }: { roomId: string }) => (
        <div data-testid="social-room-preview-page">{roomId}</div>
    ),
}));

vi.mock("./NewTimelinePanel", () => ({
    NewTimelinePanel: (props: { ref?: React.Ref<unknown> }) => {
        newTimelinePanelProps.current = props;
        useImperativeHandle(props.ref, () => newTimelinePanelHandle, []);
        return <div data-testid="new-timeline-stub" />;
    },
}));

describe("RoomView", () => {
    let cli: MockedObject<MatrixClient>;
    let room: Room;
    let rooms: Map<string, Room>;
    let stores: TestSDKContext;
    let crypto: CryptoApi;
    const globalContext = SDKContextClass.instance;

    // mute some noise
    filterConsole("RVS update", "does not have an m.room.create event", "Current version: 1", "Version capability");

    beforeEach(() => {
        mockPlatformPeg({ reload: () => {} });
        cli = vi.mocked(stubClient());
        MatrixClientBackedController.matrixClient = cli;

        const roomName = (expect.getState().currentTestName ?? "").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();

        room = new Room(`!${roomName}:example.org`, cli, "@alice:example.org");
        vi.spyOn(room, "findPredecessor");
        room.getPendingEvents = () => [];
        rooms = new Map();
        rooms.set(room.roomId, room);
        cli.getRoom.mockImplementation((roomId: string | undefined) => rooms.get(roomId || "") || null);
        cli.getRooms.mockImplementation(() => [...rooms.values()]);
        // Re-emit certain events on the mocked client
        room.on(RoomEvent.Timeline, (...args) => cli.emit(RoomEvent.Timeline, ...args));
        room.on(RoomEvent.TimelineReset, (...args) => cli.emit(RoomEvent.TimelineReset, ...args));

        DMRoomMap.makeShared(cli);
        stores = new TestSDKContext();
        // Stores which use the global context, such as RightPanelStore, would otherwise give it its own
        // room view store, which reacts to every room this file views and is never torn down
        // @ts-ignore the global context is read-only
        SDKContextClass.instance = stores;
        stores._client = cli;
        stores.rightPanelStore.useUnitTestClient(cli);

        crypto = cli.getCrypto()!;
        vi.spyOn(cli, "getCrypto").mockReturnValue(undefined);
    });

    afterEach(() => {
        // @ts-ignore the global context is read-only
        SDKContextClass.instance = globalContext;
        RoomNotificationStateStore.instance.clearRoomStates();
        unmockPlatformPeg();
        vi.clearAllMocks();

        // Can't vi.restoreAllMocks() because some tests will break
        vi.spyOn(pinnedEventHooks, "usePinnedEvents").mockRestore();
        vi.spyOn(pinnedEventHooks, "useSortedFetchedPinnedEvents").mockRestore();

        cleanup();
    });

    const mountRoomView = async (
        ref?: RefObject<RoomView | null>,
        props?: Partial<ComponentProps<typeof RoomView>>,
    ): Promise<RenderResult> => {
        if (stores.roomViewStore.getRoomId() !== room.roomId) {
            const switchedRoom = new Promise<void>((resolve) => {
                const subFn = () => {
                    if (stores.roomViewStore.getRoomId()) {
                        stores.roomViewStore.off(UPDATE_EVENT, subFn);
                        resolve();
                    }
                };
                stores.roomViewStore.on(UPDATE_EVENT, subFn);
            });

            act(() =>
                defaultDispatcher.dispatch<ViewRoomPayload>({
                    action: Action.ViewRoom,
                    room_id: room.roomId,
                    metricsTrigger: undefined,
                }),
            );

            await switchedRoom;
        }

        const roomView = render(
            <RoomView
                // threepidInvite should be optional on RoomView props
                // it is treated as optional in RoomView
                threepidInvite={undefined as any}
                forceTimeline={false}
                ref={ref}
                {...props}
            />,
            {
                wrapper: ({ children }) => (
                    <MatrixClientContext.Provider value={cli}>
                        <SDKContext.Provider value={stores}>{children}</SDKContext.Provider>
                    </MatrixClientContext.Provider>
                ),
            },
        );
        await flushPromises();
        return roomView;
    };

    const renderRoomView = async (switchRoom = true): Promise<ReturnType<typeof render>> => {
        if (switchRoom && stores.roomViewStore.getRoomId() !== room.roomId) {
            const switchedRoom = new Promise<void>((resolve) => {
                const subFn = () => {
                    if (stores.roomViewStore.getRoomId()) {
                        stores.roomViewStore.off(UPDATE_EVENT, subFn);
                        resolve();
                    }
                };
                stores.roomViewStore.on(UPDATE_EVENT, subFn);
            });

            defaultDispatcher.dispatch<ViewRoomPayload>({
                action: Action.ViewRoom,
                room_id: room.roomId,
                metricsTrigger: undefined,
            });

            await switchedRoom;
        }

        const roomView = render(
            <MatrixClientContext.Provider value={cli}>
                <SDKContext.Provider value={stores}>
                    <RoomView
                        // threepidInvite should be optional on RoomView props
                        // it is treated as optional in RoomView
                        threepidInvite={undefined}
                        forceTimeline={false}
                        onRegistered={vi.fn()}
                    />
                </SDKContext.Provider>
            </MatrixClientContext.Provider>,
        );
        await flushPromises();
        return roomView;
    };
    const getRoomViewInstance = async (): Promise<RoomView> => {
        const ref = createRef<RoomView>();
        await mountRoomView(ref);
        return ref.current!;
    };

    it("gets a room view store from MultiRoomViewStore when given a room ID", async () => {
        stores.multiRoomViewStore.getRoomViewStoreForRoom = vi.fn().mockReturnValue(stores.roomViewStore);

        const ref = createRef<RoomView>();
        render(
            <MatrixClientContext.Provider value={cli}>
                <SDKContext.Provider value={stores}>
                    <RoomView
                        threepidInvite={undefined as any}
                        forceTimeline={false}
                        ref={ref}
                        roomId="!room:example.dummy"
                    />
                </SDKContext.Provider>
            </MatrixClientContext.Provider>,
        );

        expect(stores.multiRoomViewStore.getRoomViewStoreForRoom).toHaveBeenCalledWith("!room:example.dummy");
    });

    it("should show member list right panel phase on Action.ViewUser without `payload.member`", async () => {
        const spy = vi.spyOn(stores.rightPanelStore, "showOrHidePhase");
        await renderRoomView(false);

        defaultDispatcher.dispatch<ViewUserPayload>(
            {
                action: Action.ViewUser,
                member: undefined,
            },
            true,
        );

        expect(spy).toHaveBeenCalledWith(RightPanelPhases.MemberList);
    });

    it("when there is no room predecessor, getHiddenHighlightCount should return 0", async () => {
        const instance = await getRoomViewInstance();
        expect(instance.getHiddenHighlightCount()).toBe(0);
    });

    describe("losing permission to post while the room is open", () => {
        it("swaps the composer for the no-permission notice once the state update lands", async () => {
            vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
            const maySendMessage = vi.spyOn(room, "maySendMessage").mockReturnValue(true);
            await mountRoomView();
            expect(screen.queryByText("You do not have permission to post to this room")).not.toBeInTheDocument();

            // e.g. muted (power level -1): RoomState only has the new answer by the time it emits
            // RoomStateEvent.Update - its earlier RoomStateEvent.Events still sees the old one.
            maySendMessage.mockReturnValue(false);
            act(() => {
                cli.emit(RoomStateEvent.Update, room.currentState);
            });

            expect(await screen.findByText("You do not have permission to post to this room")).toBeInTheDocument();
        });
    });

    describe("jump to bottom from a highlighted event", () => {
        const viewEvent = async (eventId: string): Promise<void> => {
            act(() =>
                defaultDispatcher.dispatch<ViewRoomPayload>(
                    {
                        action: Action.ViewRoom,
                        room_id: room.roomId,
                        event_id: eventId,
                        highlighted: true,
                        metricsTrigger: undefined,
                    },
                    true,
                ),
            );
            await flushPromises();
        };

        it("clears the highlighted event on the first jump", async () => {
            const instance = await getRoomViewInstance();
            await viewEvent("$highlighted");
            expect(instance.state.initialEventId).toBe("$highlighted");
            expect(instance.state.isInitialEventHighlighted).toBe(true);

            act(() => (instance as any).jumpToLiveTimeline());
            await flushPromises();

            // Used to fall back to the old event here, re-anchoring the timeline to it so the
            // button only worked on a second click.
            expect(instance.state.initialEventId).toBeUndefined();
        });

        it("opens a thread message's thread once, not again over a thread the user opens after", async () => {
            const rootEvent = new MatrixEvent({ event_id: "$root", room_id: room.roomId });
            const reply = new MatrixEvent({
                event_id: "$reply",
                room_id: room.roomId,
                type: "m.room.message",
                content: { "body": "hi", "m.relates_to": { rel_type: "m.thread", event_id: "$root" } },
            });
            vi.spyOn(reply, "getThread").mockReturnValue({ rootEvent } as unknown as Thread);
            vi.spyOn(room, "findEventById").mockImplementation((id) => (id === "$reply" ? reply : undefined));
            await getRoomViewInstance();
            const dispatch = vi.spyOn(defaultDispatcher, "dispatch");
            const shownThreads = (): unknown[] =>
                dispatch.mock.calls.map(([payload]) => payload).filter((p) => p.action === Action.ShowThread);

            await viewEvent("$reply");
            expect(shownThreads()).toEqual([expect.objectContaining({ rootEvent, initialEvent: reply })]);

            // The thread view says which thread it shows, which updates the store.
            act(() => defaultDispatcher.dispatch({ action: Action.ViewThread, thread_id: "$root" }, true));
            await flushPromises();
            expect(stores.roomViewStore.getInitialEventId()).toBe("$reply");

            // Then the user opens another thread.
            const count = shownThreads().length;
            act(() => defaultDispatcher.dispatch({ action: Action.ViewThread, thread_id: "$other" }, true));
            await flushPromises();
            expect(shownThreads()).toHaveLength(count);
            expect(stores.roomViewStore.getInitialEventId()).toBeNull();

            // Going to the message again does open its thread again.
            await viewEvent("$reply");
            expect(shownThreads()).toHaveLength(count + 1);
        });

        // Haven: a Social page opens the post's thread itself (SocialRoomPage).
        it("hands a thread message to a Social page instead of the right panel", async () => {
            const rootEvent = new MatrixEvent({ event_id: "$root", room_id: room.roomId });
            const reply = new MatrixEvent({ event_id: "$reply", room_id: room.roomId, type: "m.room.message" });
            vi.spyOn(reply, "getThread").mockReturnValue({ rootEvent } as unknown as Thread);
            vi.spyOn(room, "findEventById").mockImplementation((id) => (id === "$reply" ? reply : undefined));
            vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
            vi.mocked(opensAsSocial).mockReturnValue(true);
            try {
                const instance = await getRoomViewInstance();
                const dispatch = vi.spyOn(defaultDispatcher, "dispatch");

                await viewEvent("$reply");
                expect(instance.state.socialFocusEventId).toBe("$reply");
                expect(instance.state.initialEventId).toBeUndefined();
                expect(dispatch.mock.calls.some(([p]) => p.action === Action.ShowThread)).toBe(false);
            } finally {
                vi.mocked(opensAsSocial).mockReturnValue(false);
            }
        });
    });

    it("should hide the composer when hideComposer=true", async () => {
        // Join the room
        vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
        const { asFragment } = await mountRoomView(undefined, { hideComposer: true });

        expect(screen.queryByRole("textbox", { name: "Send a message…" })).not.toBeInTheDocument();
        expect(asFragment()).toMatchSnapshot();
    });

    it("should hide the header when hideHeader=true", async () => {
        // Join the room
        vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
        const { asFragment } = await mountRoomView(undefined, { hideHeader: true });

        // Check that the room name button in the header is not rendered
        expect(screen.queryByRole("button", { name: room.name })).not.toBeInTheDocument();
        expect(asFragment()).toMatchSnapshot();
    });

    it("should hide the right panel when hideRightPanel=true", async () => {
        // Join the room
        vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
        const { asFragment, rerender } = await mountRoomView(undefined);

        defaultDispatcher.dispatch<ViewUserPayload>(
            {
                action: Action.ViewUser,
                member: undefined,
            },
            true,
        );

        // Check that the right panel is rendered
        await expect(screen.findByTestId("right-panel")).resolves.toBeTruthy();
        // Now rerender with hideRightPanel=true
        rerender(<RoomView threepidInvite={undefined} forceTimeline={false} hideRightPanel={true} />);
        // Check that the right panel is not rendered
        await expect(screen.findByTestId("right-panel")).rejects.toThrow();
        expect(asFragment()).toMatchSnapshot();
    });

    it("should hide the pinned message banner when hidePinnedMessageBanner=true", async () => {
        // Join the room
        vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);

        const pinnedEvent = new MatrixEvent({
            type: EventType.RoomMessage,
            sender: "@alice:example.org",
            content: {
                body: "First pinned message",
                msgtype: "m.text",
            },
            room_id: room.roomId,
            origin_server_ts: 0,
            event_id: "$eventId",
        });

        vi.spyOn(pinnedEventHooks, "usePinnedEvents").mockReturnValue([pinnedEvent.getId()!]);
        vi.spyOn(pinnedEventHooks, "useSortedFetchedPinnedEvents").mockReturnValue([pinnedEvent]);

        const { asFragment, rerender } = await mountRoomView(undefined);
        // Check that the pinned message banner is rendered
        await expect(screen.findByTestId("pinned-message-banner")).resolves.toBeTruthy();
        // Now rerender with hidePinnedMessagesBanner=true
        rerender(<RoomView threepidInvite={undefined} forceTimeline={false} hidePinnedMessageBanner={true} />);
        // Check that the pinned message banner is not rendered
        await expect(screen.findByTestId("pinned-message-banner")).rejects.toThrow();
        expect(asFragment()).toMatchSnapshot();
    });

    describe("initial event", () => {
        let event: MatrixEvent;

        beforeEach(() => {
            vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
            event = mkMessage({ room: room.roomId, user: "@bob:example.org", msg: "Hello", event: true });
            room.getUnfilteredTimelineSet().addLiveEvent(event, { addToState: false });
        });

        // See https://github.com/element-hq/element-web/issues/27312
        it("stops showing a highlighted permalink when the room is viewed again without an event", async () => {
            const ref = createRef<RoomView>();
            await mountRoomView(ref);

            // Open a permalink, as clicking a search result does
            await act(() =>
                stores.roomViewStore.viewRoom({
                    action: Action.ViewRoom,
                    room_id: room.roomId,
                    event_id: event.getId(),
                    highlighted: true,
                    metricsTrigger: undefined,
                }),
            );
            await flushPromises();
            expect(ref.current!.state.initialEventId).toBe(event.getId());
            expect(ref.current!.state.isInitialEventHighlighted).toBe(true);

            // Jump to the bottom, which views the room without an event
            await act(() =>
                stores.roomViewStore.viewRoom({
                    action: Action.ViewRoom,
                    room_id: room.roomId,
                    metricsTrigger: undefined,
                }),
            );
            await flushPromises();

            expect(ref.current!.state.initialEventId).toBeUndefined();
            expect(ref.current!.state.isInitialEventHighlighted).toBe(false);
            // The timeline must not put the old event back into the store once it has loaded
            expect(stores.roomViewStore.getInitialEventId()).toBeNull();
        });

        it("keeps a restored scroll position when the store updates without an event", async () => {
            stores.roomScrollStateStore.setScrollState(room.roomId, { focussedEvent: event.getId()!, pixelOffset: 10 });
            const ref = createRef<RoomView>();
            await mountRoomView(ref);
            expect(ref.current!.state.initialEventId).toBe(event.getId());

            // A store update which is not about the timeline position
            await act(() =>
                defaultDispatcher.dispatch(
                    { action: "reply_to_event", event, context: TimelineRenderingType.Room },
                    true,
                ),
            );
            expect(stores.roomViewStore.getQuotingEvent()).toBe(event);
            await flushPromises();

            expect(ref.current!.state.initialEventId).toBe(event.getId());
        });
    });

    describe("enableReadReceiptsAndMarkersOnActivity", () => {
        it.each([
            {
                enabled: false,
                testName: "should send read receipts and update read marker on focus when disabled",
                checkCall: (sendReadReceiptsSpy: Mock, updateReadMarkerSpy: Mock) => {
                    expect(sendReadReceiptsSpy).toHaveBeenCalled();
                    expect(updateReadMarkerSpy).toHaveBeenCalled();
                },
            },
            {
                enabled: true,
                testName: "should not send read receipts and update read marker on focus when enabled",
                checkCall: (sendReadReceiptsSpy: Mock, updateReadMarkerSpy: Mock) => {
                    expect(sendReadReceiptsSpy).not.toHaveBeenCalled();
                    expect(updateReadMarkerSpy).not.toHaveBeenCalled();
                },
            },
        ])("$testName", async ({ enabled, checkCall }) => {
            // Join the room
            vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
            const ref = createRef<RoomView>();
            await mountRoomView(ref, {
                enableReadReceiptsAndMarkersOnActivity: enabled,
            });

            // Wait for the timeline to be rendered
            await waitFor(() => expect(screen.getByTestId("timeline")).not.toBeNull());

            // Get the RoomView instance and mock the messagePanel methods
            const instance = ref.current!;
            const sendReadReceiptsSpy = vi.fn();
            const updateReadMarkerSpy = vi.fn();
            // @ts-ignore - accessing private property for testing
            instance.messagePanel = {
                sendReadReceipts: sendReadReceiptsSpy,
                updateReadMarker: updateReadMarkerSpy,
                getScrollState: vi.fn(),
            };

            // Find the main RoomView div and trigger focus
            const timeline = screen.getByTestId("timeline");
            fireEvent.focus(timeline);

            // Verify that sendReadReceipts and updateReadMarker were called or not based on the enabled state
            checkCall(sendReadReceiptsSpy, updateReadMarkerSpy);
        });
    });

    describe("invites", () => {
        beforeEach(() => {
            const member = new RoomMember(room.roomId, cli.getSafeUserId());
            member.membership = KnownMembership.Invite;
            member.events.member = new MatrixEvent({
                sender: "@bob:example.org",
                content: { membership: KnownMembership.Invite },
            });
            room.getMyMembership = vi.fn().mockReturnValue(KnownMembership.Invite);
            room.getMember = vi.fn().mockReturnValue(member);
        });

        it("renders an invite room", async () => {
            const { asFragment } = await mountRoomView();
            expect(asFragment()).toMatchSnapshot();
        });

        it("handles accepting an invite", async () => {
            const { getByRole } = await mountRoomView();

            fireEvent.click(getByRole("button", { name: "Accept" }));

            await expect(untilDispatch(Action.JoinRoomReady, defaultDispatcher)).resolves.toStrictEqual(
                expect.objectContaining({
                    roomId: "!roomviewinviteshandlesacceptinganinvite:example.org",
                }),
            );
        });
        it("handles declining an invite", async () => {
            const { getByRole } = await mountRoomView();
            vi.spyOn(Modal, "createDialog").mockReturnValue({
                finished: Promise.resolve([true, false, false]),
                close: vi.fn(),
            });
            await fireEvent.click(getByRole("button", { name: "Decline" }));
            await waitFor(() => expect(cli.leave).toHaveBeenCalledWith(room.roomId));
            expect(cli.setIgnoredUsers).not.toHaveBeenCalled();
        });
        it("handles declining an invite and ignoring the user", async () => {
            const { getByRole } = await mountRoomView();
            cli.getIgnoredUsers.mockReturnValue(["@carol:example.org"]);
            vi.spyOn(Modal, "createDialog").mockReturnValue({
                finished: Promise.resolve([true, true, false]),
                close: vi.fn(),
            });
            await act(() => fireEvent.click(getByRole("button", { name: "Decline and block" })));
            expect(cli.leave).toHaveBeenCalledWith(room.roomId);
            expect(cli.setIgnoredUsers).toHaveBeenCalledWith(["@carol:example.org", "@bob:example.org"]);
        });
        it("prevents ignoring own user", async () => {
            const member = new RoomMember(room.roomId, cli.getSafeUserId());
            member.membership = KnownMembership.Invite;
            member.events.member = new MatrixEvent({
                /*
                It doesn't matter that this is an invite event coming from own user, we just
                want to simulate a situation where the sender of the membership event somehow
                ends up being own user.
                 */
                sender: cli.getSafeUserId(),
                content: { membership: KnownMembership.Invite },
            });
            vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Invite);
            vi.spyOn(room, "getMember").mockReturnValue(member);

            const { getByRole } = await mountRoomView();
            cli.getIgnoredUsers.mockReturnValue(["@carol:example.org"]);
            vi.spyOn(Modal, "createDialog").mockReturnValue({
                finished: Promise.resolve([true, true, false]),
                close: vi.fn(),
            });

            await act(() => fireEvent.click(getByRole("button", { name: "Decline and block" })));

            // Should show error in a modal dialog
            await waitFor(() => {
                expect(Modal.createDialog).toHaveBeenLastCalledWith(ErrorDialog, {
                    title: "Failed to reject invite",
                    description: "Cannot determine which user to ignore since the member event has changed.",
                });
            });

            // The ignore call should not go through
            expect(cli.setIgnoredUsers).not.toHaveBeenCalled();
        });
        it("handles declining an invite and reporting the room", async () => {
            const { getByRole } = await mountRoomView();
            vi.spyOn(Modal, "createDialog").mockReturnValue({
                finished: Promise.resolve([true, false, "with a reason"]),
                close: vi.fn(),
            });
            await fireEvent.click(getByRole("button", { name: "Decline and block" }));
            expect(cli.leave).toHaveBeenCalledWith(room.roomId);
            expect(cli.reportRoom).toHaveBeenCalledWith(room.roomId, "with a reason");
        });
    });

    describe("when there is an old room", () => {
        let instance: RoomView;
        let oldRoom: Room;

        beforeEach(async () => {
            instance = await getRoomViewInstance();
            oldRoom = new Room("!old:example.com", cli, cli.getSafeUserId());
            rooms.set(oldRoom.roomId, oldRoom);
            vi.spyOn(room, "findPredecessor").mockReturnValue({ roomId: oldRoom.roomId });
        });

        it("and it has 0 unreads, getHiddenHighlightCount should return 0", async () => {
            vi.spyOn(oldRoom, "getUnreadNotificationCount").mockReturnValue(0);
            expect(instance.getHiddenHighlightCount()).toBe(0);
        });

        it("and it has 23 unreads, getHiddenHighlightCount should return 23", async () => {
            vi.spyOn(oldRoom, "getUnreadNotificationCount").mockReturnValue(23);
            expect(instance.getHiddenHighlightCount()).toBe(23);
        });
    });

    it("updates url preview visibility on encryption state change", async () => {
        room.getMyMembership = vi.fn().mockReturnValue(KnownMembership.Join);
        vi.spyOn(cli, "getCrypto").mockReturnValue(crypto);
        // we should be starting unencrypted
        expect(await cli.getCrypto()?.isEncryptionEnabledInRoom(room.roomId)).toEqual(false);

        const roomViewInstance = await getRoomViewInstance();

        // in a default (non-encrypted room, it should start out with url previews enabled)
        // This is a white-box test in that we're asserting things about the state, which
        // is not ideal, but asserting that a URL preview just isn't there could risk the
        // test being invalid because the previews just hasn't rendered yet. This feels
        // like the safest way I think?
        // This also relies on the default settings being URL previews on normally and
        // off for e2e rooms because 1) it's probably useful to assert this and
        // 2) SettingsStore is a static class and so very hard to mock out.
        expect(roomViewInstance.state.showUrlPreview).toBe(true);

        // now enable encryption
        vi.spyOn(cli.getCrypto()!, "isEncryptionEnabledInRoom").mockResolvedValue(true);

        // and fake an encryption event into the room to prompt it to re-check
        act(() => {
            const encryptionEvent = new MatrixEvent({
                type: EventType.RoomEncryption,
                sender: cli.getUserId()!,
                content: {},
                event_id: "someid",
                room_id: room.roomId,
            });
            const roomState = room.getLiveTimeline().getState(EventTimeline.FORWARDS)!;
            cli.emit(RoomStateEvent.Events, encryptionEvent, roomState, null);
        });

        // URL previews should now be disabled
        await waitFor(() => expect(roomViewInstance.state.showUrlPreview).toBe(false));
    });

    it("should not display the timeline when the room encryption is loading", async () => {
        vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
        vi.spyOn(cli, "getCrypto").mockReturnValue(crypto);
        const deferred = Promise.withResolvers<boolean>();
        vi.spyOn(cli.getCrypto()!, "isEncryptionEnabledInRoom").mockImplementation(() => deferred.promise);

        const { asFragment, container } = await mountRoomView();
        expect(container.querySelector(".mx_RoomView_messagePanel")).toBeNull();
        expect(asFragment()).toMatchSnapshot();

        deferred.resolve(true);
        await waitFor(() => expect(container.querySelector(".mx_RoomView_messagePanel")).not.toBeNull());
        expect(asFragment()).toMatchSnapshot();
    });

    it("updates live timeline when a timeline reset happens", async () => {
        const roomViewInstance = await getRoomViewInstance();
        const oldTimeline = roomViewInstance.state.liveTimeline;

        act(() => room.getUnfilteredTimelineSet().resetLiveTimeline());
        expect(roomViewInstance.state.liveTimeline).not.toEqual(oldTimeline);
    });

    it("should update when the e2e status when the user verification changed", async () => {
        room.currentState.setStateEvents([
            mkRoomMemberJoinEvent(cli.getSafeUserId(), room.roomId),
            mkRoomMemberJoinEvent("user@example.com", room.roomId),
        ]);
        room.getMyMembership = vi.fn().mockReturnValue(KnownMembership.Join);
        // Not all the calls to cli.isRoomEncrypted are migrated, so we need to mock both.
        vi.mocked(cli.isRoomEncrypted).mockReturnValue(true);
        vi.spyOn(cli, "getCrypto").mockReturnValue(crypto);
        vi.spyOn(cli.getCrypto()!, "isEncryptionEnabledInRoom").mockResolvedValue(true);
        vi.spyOn(cli.getCrypto()!, "getUserVerificationStatus").mockResolvedValue(
            new UserVerificationStatus(false, false, false),
        );
        vi.spyOn(cli.getCrypto()!, "getUserDeviceInfo").mockResolvedValue(
            new Map([["user@example.com", new Map<string, any>()]]),
        );

        const { container } = await renderRoomView();
        // We no longer show the grey shield for encrypted rooms, so it should not be there.
        await waitFor(() => expect(container.querySelector(".mx_E2EIcon")).not.toBeInTheDocument());

        const verificationStatus = new UserVerificationStatus(true, true, false);
        vi.spyOn(cli.getCrypto()!, "getUserVerificationStatus").mockResolvedValue(verificationStatus);
        cli.emit(CryptoEvent.UserTrustStatusChanged, cli.getSafeUserId(), verificationStatus);
        await waitFor(() =>
            expect(container.querySelector(".mx_E2EIcon")).toHaveAccessibleName("Everyone in this room is verified"),
        );
    });

    describe("video rooms", () => {
        beforeEach(async () => {
            await setupAsyncStoreWithClient(CallStore.instance, MatrixClientPeg.safeGet());
            // Make it a video room
            room.isElementVideoRoom = () => true;
            await SettingsStore.setValue("feature_video_rooms", null, SettingLevel.DEVICE, true);
        });

        it("opens the chat panel by default", async () => {
            vi.spyOn(NotificationState.prototype, "isUnread", "get").mockReturnValue(false);
            await mountRoomView();
            expect(stores.rightPanelStore.isOpen).toEqual(true);
            expect(stores.rightPanelStore.currentCard.phase).toEqual(RightPanelPhases.Timeline);
        });

        it("should render joined video room view", async () => {
            vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
            const { asFragment } = await mountRoomView();
            expect(asFragment()).toMatchSnapshot();
        });

        it("should open timeline card when navigating to permalink", async () => {
            vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
            await mountRoomView();

            stores.rightPanelStore.setCard({ phase: RightPanelPhases.RoomSummary });

            expect(stores.rightPanelStore.isOpen).toEqual(true);
            expect(stores.rightPanelStore.currentCard.phase).not.toEqual(RightPanelPhases.Timeline);

            await stores.roomViewStore.viewRoom({
                action: Action.ViewRoom,
                room_id: stores.roomViewStore.getRoomId()!,
                event_id: "$eventId",
                metricsTrigger: undefined,
            });

            expect(stores.rightPanelStore.isOpen).toEqual(true);
            expect(stores.rightPanelStore.currentCard.phase).toEqual(RightPanelPhases.Timeline);
        });
    });

    // Haven: a profile or group's Social page opens its chat as this room's Timeline card in the shared
    // right panel store; coming back to the room must not show it next to the room's own timeline.
    it("closes a chat card left open for the room by another view", async () => {
        vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
        stores.rightPanelStore.setCard({ phase: RightPanelPhases.Timeline }, true, room.roomId);
        expect(stores.rightPanelStore.isOpenForRoom(room.roomId)).toEqual(true);

        await mountRoomView();

        await waitFor(() => expect(stores.rightPanelStore.isOpenForRoom(room.roomId)).toEqual(false));
        expect(screen.queryByRole("complementary")).toBe(null);
        // Opening the right panel again shows the room summary, not the chat
        act(() => stores.rightPanelStore.show(room.roomId));
        expect(stores.rightPanelStore.currentCardForRoom(room.roomId).phase).toEqual(RightPanelPhases.RoomSummary);
    });

    // Haven: with the room shown as its Social page, that chat card is the only timeline on screen.
    it("keeps the chat card open next to a Social page", async () => {
        vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
        vi.mocked(opensAsSocial).mockReturnValue(true);
        try {
            await mountRoomView();
            expect(await screen.findByTestId("social-room-page")).toBeInTheDocument();
            act(() => stores.rightPanelStore.setCard({ phase: RightPanelPhases.Timeline }, true, room.roomId));
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(stores.rightPanelStore.isOpenForRoom(room.roomId)).toEqual(true);
            expect(stores.rightPanelStore.currentCardForRoom(room.roomId).phase).toEqual(RightPanelPhases.Timeline);
        } finally {
            vi.mocked(opensAsSocial).mockReturnValue(false);
        }
    });

    describe("group calls", () => {
        beforeEach(async () => {
            await setupAsyncStoreWithClient(CallStore.instance, MatrixClientPeg.safeGet());
            vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Join);
        });

        it("opens the chat panel if there are unread messages while a widget is maximised", async () => {
            const maximisedSpy = vi.spyOn(stores.widgetLayoutStore, "hasMaximisedWidget").mockReturnValue(true);
            const unreadSpy = vi.spyOn(NotificationState.prototype, "isUnread", "get").mockReturnValue(true);
            await mountRoomView();
            expect(stores.rightPanelStore.isOpen).toEqual(true);
            expect(stores.rightPanelStore.currentCard.phase).toEqual(RightPanelPhases.Timeline);
            // This file does not restore mocks between tests, and both spies are on shared objects
            maximisedSpy.mockRestore();
            unreadSpy.mockRestore();
        });

        it("hides the right panel chat when closing a call", async () => {
            await mountRoomView();

            // Open the call
            await act(() =>
                stores.roomViewStore.viewRoom({
                    action: Action.ViewRoom,
                    room_id: stores.roomViewStore.getRoomId()!,
                    event_id: "$eventId",
                    metricsTrigger: undefined,
                    view_call: true,
                }),
            );
            // Open the chat in the right panel
            act(() => stores.rightPanelStore.setCard({ phase: RightPanelPhases.Timeline }));
            // Chat should be visible in the right panel
            await findByRole(await screen.findByRole("complementary"), "heading", { name: "Chat" });

            // Close the call
            await act(() =>
                stores.roomViewStore.viewRoom({
                    action: Action.ViewRoom,
                    room_id: stores.roomViewStore.getRoomId()!,
                    event_id: "$eventId",
                    metricsTrigger: undefined,
                    view_call: false,
                }),
            );
            // Right panel should be gone
            expect(screen.queryByRole("complementary")).toBe(null);
            // Opening the right panel again should just show the room summary
            act(() => stores.rightPanelStore.show(room.roomId));
            await findByRole(await screen.findByRole("complementary"), "heading", { name: room.roomId });
        });

        it("hides the right panel chat when returning to a room that previously showed a call", async () => {
            const room2 = new Room(`!roomswitchtest:example.org`, cli, "@alice:example.org");
            rooms.set(room2.roomId, room2);
            await mountRoomView();

            // Open the call
            await act(() =>
                stores.roomViewStore.viewRoom({
                    action: Action.ViewRoom,
                    room_id: room.roomId,
                    event_id: "$eventId",
                    metricsTrigger: undefined,
                    view_call: true,
                }),
            );
            // Open the chat in the right panel
            act(() => stores.rightPanelStore.setCard({ phase: RightPanelPhases.Timeline }));
            // Chat should be visible in the right panel
            await findByRole(await screen.findByRole("complementary"), "heading", { name: "Chat" });

            // Navigate away to another room
            await act(() =>
                stores.roomViewStore.viewRoom({
                    action: Action.ViewRoom,
                    room_id: room2.roomId,
                    event_id: "$eventId",
                    metricsTrigger: undefined,
                }),
            );
            // Navigate back to the original room
            await act(() =>
                stores.roomViewStore.viewRoom({
                    action: Action.ViewRoom,
                    room_id: room.roomId,
                    event_id: "$eventId",
                    metricsTrigger: undefined,
                }),
            );
            // Right panel should be gone
            expect(screen.queryByRole("complementary")).toBe(null);
        });
    });

    describe("for a local room", () => {
        let localRoom: LocalRoom;

        beforeEach(async () => {
            // Haven: LocalRoomView's encryption toggle asks the server whether encryption is forced for
            // private chats (checkUserIsAllowedToChangeEncryption, same as CreateRoomDialog) on mount.
            cli.doesServerForceEncryptionForPreset = vi.fn().mockResolvedValue(false);
            localRoom = room = await createDmLocalRoom(cli, [new DirectoryMember({ user_id: "@user:example.com" })]);
            rooms.set(localRoom.roomId, localRoom);
            cli.store.storeRoom(room);
        });

        it("should remove the room from the store on unmount", async () => {
            const { unmount } = await renderRoomView();
            unmount();
            expect(cli.store.removeRoom).toHaveBeenCalledWith(room.roomId);
        });

        describe("in state NEW", () => {
            it("should match the snapshot", async () => {
                const { container } = await renderRoomView();
                expect(container).toMatchSnapshot();
            });

            describe("that is encrypted", () => {
                beforeEach(() => {
                    // Not all the calls to cli.isRoomEncrypted are migrated, so we need to mock both.
                    vi.mocked(cli.isRoomEncrypted).mockReturnValue(true);
                    vi.spyOn(cli, "getCrypto").mockReturnValue(crypto);
                    vi.spyOn(cli.getCrypto()!, "isEncryptionEnabledInRoom").mockResolvedValue(true);
                    vi.spyOn(cli.getCrypto()!, "getUserVerificationStatus").mockResolvedValue(
                        new UserVerificationStatus(false, false, false),
                    );
                    localRoom.encrypted = true;
                    localRoom.currentState.setStateEvents([
                        new MatrixEvent({
                            event_id: `~${localRoom.roomId}:${cli.makeTxnId()}`,
                            type: EventType.RoomEncryption,
                            content: {
                                algorithm: MEGOLM_ENCRYPTION_ALGORITHM,
                            },
                            sender: cli.getUserId()!,
                            state_key: "",
                            room_id: localRoom.roomId,
                            origin_server_ts: Date.now(),
                        }),
                    ]);
                });

                it("should match the snapshot", async () => {
                    const { container } = await renderRoomView();
                    // Haven: wait for the pre-send encryption toggle to settle (it becomes enabled once the
                    // permission check resolves) so waitFor doesn't retry the snapshot against a changing DOM -
                    // each retry consumes a snapshot number, which made this one's count vary from run to run.
                    await waitFor(() =>
                        expect(screen.getByRole("switch", { name: "Enable end-to-end encryption" })).toBeEnabled(),
                    );
                    await waitFor(() => expect(container).toMatchSnapshot());
                });
            });
        });

        // Haven: regression coverage for LocalRoomView's "Enable end-to-end encryption" toggle on the
        // pre-send DM screen (see LocalRoomView in RoomView.tsx) - matches CreateRoomDialog's own toggle
        // for default/forced handling, and has to push every change through to LocalRoom.setEncrypted
        // (what createRoomFromLocalRoom actually reads) and back up into RoomView's own isRoomEncrypted /
        // e2eStatus state (what the composer's crossed-out lock keys off).
        describe("encryption toggle", () => {
            const toggleName = "Enable end-to-end encryption";
            const getToggle = (): HTMLInputElement => screen.getByRole("switch", { name: toggleName });
            const unencryptedComposer = (container: HTMLElement): Element | null =>
                container.querySelector(
                    '.mx_MessageComposer [aria-label="Messages in this room are not end-to-end encrypted"]',
                );

            beforeEach(() => {
                // Same crypto stubbing as "that is encrypted" above - RoomView only computes isRoomEncrypted /
                // e2eStatus at all when a crypto API is available.
                vi.spyOn(cli, "getCrypto").mockReturnValue(crypto);
                vi.spyOn(cli.getCrypto()!, "isEncryptionEnabledInRoom").mockResolvedValue(false);
                vi.spyOn(cli.getCrypto()!, "getUserVerificationStatus").mockResolvedValue(
                    new UserVerificationStatus(false, false, false),
                );
            });

            it("renders directly under the room intro, inside its own form", async () => {
                await renderRoomView();
                const toggle = await screen.findByRole("switch", { name: toggleName });

                // Compared by class rather than element identity - happy-dom won't hand back the same
                // object for a <form> reached via closest() and via sibling traversal.
                const form = toggle.closest("form");
                expect(form).not.toBeNull();
                expect(form!.previousElementSibling?.classList.contains("mx_NewRoomIntro")).toBe(true);
            });

            it("defaults to on, and toggleable, when the server doesn't say otherwise", async () => {
                await renderRoomView();

                await waitFor(() => expect(getToggle()).toBeEnabled());
                expect(getToggle()).toBeChecked();
                expect(localRoom.encrypted).toBe(true);
                expect(localRoom.isEncryptionEnabled()).toBe(true);
            });

            it("defaults to off when the well-known sets io.element.e2ee default to false", async () => {
                vi.spyOn(cli, "getClientWellKnown").mockReturnValue({ "io.element.e2ee": { default: false } });

                const { container } = await renderRoomView();

                await waitFor(() => expect(getToggle()).toBeEnabled());
                expect(getToggle()).not.toBeChecked();
                expect(localRoom.encrypted).toBe(false);
                expect(localRoom.isEncryptionEnabled()).toBe(false);
                await waitFor(() => expect(unencryptedComposer(container)).not.toBeNull());
            });

            it("is locked on when the server forces encryption for private chats", async () => {
                cli.doesServerForceEncryptionForPreset = vi.fn().mockResolvedValue(true);
                vi.spyOn(cli, "getClientWellKnown").mockReturnValue({ "io.element.e2ee": { default: false } });

                await renderRoomView();

                await waitFor(() => expect(getToggle()).toBeDisabled());
                expect(getToggle()).toBeChecked();
                expect(localRoom.encrypted).toBe(true);
            });

            it("is locked off when the well-known force-disables encryption", async () => {
                vi.spyOn(cli, "getClientWellKnown").mockReturnValue({
                    "io.element.e2ee": { default: false, force_disable: true },
                });

                await renderRoomView();

                await waitFor(() => expect(getToggle()).toBeDisabled());
                expect(getToggle()).not.toBeChecked();
                expect(localRoom.encrypted).toBe(false);
            });

            it("pushes each change through to LocalRoom.setEncrypted and the composer", async () => {
                const setEncrypted = vi.spyOn(localRoom, "setEncrypted");
                const { container } = await renderRoomView();
                await waitFor(() => expect(getToggle()).toBeEnabled());
                expect(getToggle()).toBeChecked();

                fireEvent.click(getToggle());

                await waitFor(() => expect(getToggle()).not.toBeChecked());
                expect(setEncrypted).toHaveBeenLastCalledWith(cli, false);
                expect(localRoom.encrypted).toBe(false);
                expect(localRoom.isEncryptionEnabled()).toBe(false);
                await waitFor(() => expect(unencryptedComposer(container)).not.toBeNull());

                fireEvent.click(getToggle());

                await waitFor(() => expect(getToggle()).toBeChecked());
                expect(setEncrypted).toHaveBeenLastCalledWith(cli, true);
                expect(localRoom.encrypted).toBe(true);
                expect(localRoom.isEncryptionEnabled()).toBe(true);
                await waitFor(() => expect(unencryptedComposer(container)).toBeNull());
            });

            it("clears RoomView's e2eStatus once the room is toggled back to unencrypted", async () => {
                // updateRoomEncrypted() used to only ever set e2eStatus, never clear it - harmless for a real
                // room (encryption can't be switched back off there) but a toggle can, and the composer keys
                // off e2eStatus being truthy alone.
                const ref = createRef<RoomView>();
                await mountRoomView(ref);
                await waitFor(() => expect(getToggle()).toBeEnabled());
                await waitFor(() => expect(ref.current!.state.e2eStatus).toBeDefined());
                expect(ref.current!.state.isRoomEncrypted).toBe(true);

                fireEvent.click(getToggle());

                await waitFor(() => expect(ref.current!.state.isRoomEncrypted).toBe(false));
                expect(ref.current!.state.e2eStatus).toBeUndefined();
            });
        });

        it("in state CREATING should match the snapshot", async () => {
            localRoom.state = LocalRoomState.CREATING;
            const { container } = await renderRoomView();
            expect(container).toMatchSnapshot();
        });

        describe("in state ERROR", () => {
            beforeEach(async () => {
                localRoom.state = LocalRoomState.ERROR;
            });

            it("should match the snapshot", async () => {
                const { container } = await renderRoomView();
                expect(container).toMatchSnapshot();
            });

            it("clicking retry should set the room state to new dispatch a local room event", async () => {
                vi.spyOn(defaultDispatcher, "dispatch");
                const { getByText } = await renderRoomView();
                fireEvent.click(getByText("Retry"));
                expect(localRoom.state).toBe(LocalRoomState.NEW);
                expect(defaultDispatcher.dispatch).toHaveBeenCalledWith({
                    action: "local_room_event",
                    roomId: room.roomId,
                });
            });
        });
    });

    describe("when rendering a DM room with a single third-party invite", () => {
        beforeEach(async () => {
            room.currentState.setStateEvents([
                mkRoomMemberJoinEvent(cli.getSafeUserId(), room.roomId),
                mkThirdPartyInviteEvent(cli.getSafeUserId(), "user@example.com", room.roomId),
            ]);
            vi.spyOn(DMRoomMap.shared(), "getUserIdForRoomId").mockReturnValue(cli.getSafeUserId());
            vi.spyOn(DMRoomMap.shared(), "getRoomIds").mockReturnValue(new Set([room.roomId]));
            vi.spyOn(cli, "getCrypto").mockReturnValue(crypto);
            vi.spyOn(cli.getCrypto()!, "isEncryptionEnabledInRoom").mockResolvedValue(true);
            await renderRoomView();
        });

        it("should render the »waiting for third-party« view", () => {
            const brand = SdkConfig.get().brand;
            expect(screen.getByText(`Waiting for users to join ${brand}`)).toBeInTheDocument();
            expect(
                screen.getByText(
                    `Once invited users have joined ${brand}, you will be able to chat and the room will be end-to-end encrypted`,
                ),
            ).toBeInTheDocument();

            // no message composer
            expect(screen.queryByText("Send a message…")).not.toBeInTheDocument();
            expect(screen.queryByText("Send a message…")).not.toBeInTheDocument();
        });
    });

    it("should show error view if failed to look up room alias", async () => {
        const { asFragment, findByText } = await renderRoomView(false);

        act(() =>
            defaultDispatcher.dispatch<ViewRoomErrorPayload>({
                action: Action.ViewRoomError,
                room_alias: "#addy:server",
                room_id: null,
                err: new MatrixError({ errcode: "M_NOT_FOUND" }),
            }),
        );
        await emitPromise(stores.roomViewStore, UPDATE_EVENT);

        await findByText("Are you sure you're at the right place?");
        expect(asFragment()).toMatchSnapshot();
    });

    describe("rooms the client does not know about", () => {
        beforeEach(() => {
            // All we know about the room is what its summary tells us
            rooms.delete(room.roomId);
        });

        it("peeks into a world readable room", async () => {
            cli.getRoomSummary.mockResolvedValue({
                room_id: room.roomId,
                world_readable: true,
                guest_can_join: true,
                num_joined_members: 1,
            });
            cli.peekInRoom.mockResolvedValue(room);

            const instance = await getRoomViewInstance();

            expect(cli.peekInRoom).toHaveBeenCalledWith(room.roomId);
            expect(instance.state.room).toBe(room);
            expect(instance.state.isPeeking).toBe(true);
            expect(instance.state.peekAndSummaryLoading).toBe(false);
        });

        it("shows the join prompt when peeking fails", async () => {
            cli.getRoomSummary.mockResolvedValue({
                room_id: room.roomId,
                name: "Summary name",
                world_readable: true,
                guest_can_join: true,
                num_joined_members: 1,
            });
            cli.peekInRoom.mockRejectedValue(new MatrixError({ errcode: "M_FORBIDDEN" }));

            const ref = createRef<RoomView>();
            await mountRoomView(ref, { oobData: { name: undefined } });
            const instance = ref.current!;

            expect(screen.getByRole("button", { name: "Join the discussion" })).toBeInTheDocument();
            expect(screen.getByText("Summary name can't be previewed. Do you want to join it?")).toBeInTheDocument();
            expect(instance.state.isPeeking).toBe(false);
        });

        it("does not peek into a room which is not world readable and hands the summary to the store", async () => {
            const summary = {
                room_id: room.roomId,
                membership: KnownMembership.Leave,
                world_readable: false,
                guest_can_join: false,
                num_joined_members: 1,
            };
            cli.getRoomSummary.mockResolvedValue(summary);

            await mountRoomView();

            expect(cli.peekInRoom).not.toHaveBeenCalled();
            expect(screen.getByRole("button", { name: "Join the discussion" })).toBeInTheDocument();
            expect(stores.roomViewStore.getRoomSummary()).toEqual(summary);
        });

        // Haven: a profile or group this server can't read shows Social's follow page, not the knock
        // screen (SocialRoomPreviewPage).
        it("shows Social's follow page for a profile it can't peek into", async () => {
            const summary = {
                room_id: room.roomId,
                room_type: "org.matrix.msc4501.social.profile",
                join_rule: "knock_restricted",
                world_readable: true,
                guest_can_join: false,
                num_joined_members: 1,
            } as unknown as Awaited<ReturnType<MatrixClient["getRoomSummary"]>>;
            cli.getRoomSummary.mockResolvedValue(summary);
            cli.peekInRoom.mockRejectedValue(new MatrixError({ errcode: "M_FORBIDDEN" }));
            vi.mocked(socialPreviewFromSummary).mockReturnValue({ joinRule: "knock", name: "Profile" });

            try {
                await mountRoomView();

                expect(await screen.findByTestId("social-room-preview-page")).toHaveTextContent(room.roomId);
                expect(vi.mocked(socialPreviewFromSummary)).toHaveBeenCalledWith(summary);
                expect(screen.queryByRole("button", { name: "Join the discussion" })).not.toBeInTheDocument();
            } finally {
                vi.mocked(socialPreviewFromSummary).mockReturnValue(null);
            }
        });

        it("peeks into a room we have already joined", async () => {
            cli.getRoomSummary.mockResolvedValue({
                room_id: room.roomId,
                membership: KnownMembership.Join,
                world_readable: false,
                guest_can_join: false,
                num_joined_members: 1,
            });
            cli.peekInRoom.mockResolvedValue(room);

            const instance = await getRoomViewInstance();

            expect(cli.peekInRoom).toHaveBeenCalledWith(room.roomId);
            expect(instance.state.room).toBe(room);
            expect(instance.state.peekAndSummaryLoading).toBe(false);
        });
    });

    describe("knock rooms", () => {
        const client = createTestClient();

        beforeEach(() => {
            vi.spyOn(SettingsStore, "getValue").mockImplementation((setting) => setting === "feature_ask_to_join");
            vi.spyOn(room, "getJoinRule").mockReturnValue(JoinRule.Knock);
            vi.spyOn(defaultDispatcher, "dispatch");
        });

        it("allows to request to join", async () => {
            vi.spyOn(MatrixClientPeg, "safeGet").mockReturnValue(client);
            vi.spyOn(client, "knockRoom").mockResolvedValue({ room_id: room.roomId });

            await mountRoomView();
            fireEvent.click(screen.getByRole("button", { name: "Request to join" }));
            await untilDispatch(Action.SubmitAskToJoin, defaultDispatcher);

            expect(defaultDispatcher.dispatch).toHaveBeenCalledWith({
                action: "submit_ask_to_join",
                roomId: room.roomId,
                opts: { reason: undefined },
            });
        });

        it("allows to request to join a room we don't know about yet", async () => {
            rooms.delete(room.roomId);
            cli.getRoomSummary.mockResolvedValue({
                room_id: room.roomId,
                join_rule: JoinRule.Knock,
                world_readable: false,
                guest_can_join: false,
                num_joined_members: 1,
            });

            await mountRoomView();

            expect(screen.getByRole("heading", { name: "Ask to join?" })).toBeInTheDocument();
            expect(cli.peekInRoom).not.toHaveBeenCalled();
        });

        it("shows the join prompt instead of asking to join for a member of an allowed space", async () => {
            const spaceId = "!space:example.org";
            const space = new Room(spaceId, cli, cli.getSafeUserId());
            vi.spyOn(space, "getMyMembership").mockReturnValue(KnownMembership.Join);
            rooms.set(spaceId, space);
            rooms.delete(room.roomId);
            cli.getRoomSummary.mockResolvedValue({
                room_id: room.roomId,
                join_rule: JoinRule.KnockRestricted,
                allowed_room_ids: [spaceId],
                world_readable: false,
                guest_can_join: false,
                num_joined_members: 1,
            });

            await mountRoomView();

            expect(screen.getByRole("button", { name: "Join the discussion" })).toBeInTheDocument();
            expect(screen.queryByRole("heading", { name: "Ask to join?" })).not.toBeInTheDocument();
        });

        it("shows the join prompt when the room summary cannot be fetched", async () => {
            rooms.delete(room.roomId);
            cli.getRoomSummary.mockRejectedValue(new MatrixError({ errcode: "M_NOT_FOUND" }));

            await mountRoomView();

            expect(screen.getByRole("button", { name: "Join the discussion" })).toBeInTheDocument();
        });

        it("allows to cancel a join request", async () => {
            vi.spyOn(MatrixClientPeg, "safeGet").mockReturnValue(client);
            vi.spyOn(client, "leave").mockResolvedValue({});
            vi.spyOn(room, "getMyMembership").mockReturnValue(KnownMembership.Knock);

            await mountRoomView();
            fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));
            await untilDispatch(Action.CancelAskToJoin, defaultDispatcher);

            expect(defaultDispatcher.dispatch).toHaveBeenCalledWith({
                action: "cancel_ask_to_join",
                roomId: room.roomId,
            });
        });
    });

    describe("message search", () => {
        const stubElementHover = (el: Element): (() => void) => {
            const original = HTMLElement.prototype.matches;
            const spy = vi.spyOn(HTMLElement.prototype, "matches").mockImplementation(function (
                this: HTMLElement,
                selector: string,
            ) {
                if (selector === ":hover") return this === el;
                return original.call(this, selector);
            });
            return () => spy.mockRestore();
        };

        it("should close search results when edit is clicked", async () => {
            room.getMyMembership = vi.fn().mockReturnValue(KnownMembership.Join);

            const eventMapper = (obj: Partial<IEvent>) => new MatrixEvent(obj);

            const roomViewRef = createRef<RoomView>();
            const { container, getByText, findByLabelText } = await mountRoomView(roomViewRef);
            await waitFor(() => expect(roomViewRef.current).toBeTruthy());
            act(() =>
                roomViewRef.current!.setState({
                    search: {
                        searchId: 1,
                        roomId: room.roomId,
                        term: "search term",
                        scope: SearchScope.Room,
                        promise: Promise.resolve({
                            results: [
                                SearchResult.fromJson(
                                    {
                                        rank: 1,
                                        result: {
                                            content: {
                                                body: "search term",
                                                msgtype: "m.text",
                                            },
                                            type: "m.room.message",
                                            event_id: "$eventId",
                                            sender: cli.getSafeUserId(),
                                            origin_server_ts: 123456789,
                                            room_id: room.roomId,
                                        },
                                        context: {
                                            events_before: [],
                                            events_after: [],
                                            profile_info: {},
                                        },
                                    },
                                    eventMapper,
                                ),
                            ],
                            highlights: [],
                            count: 1,
                        }),
                        inProgress: false,
                        count: 1,
                    },
                }),
            );

            await waitFor(() => {
                expect(container.querySelector(".mx_RoomView_searchResultsPanel")).toBeVisible();
            });

            const searchResultTile = getByText("search term").closest(".mx_EventTile");
            expect(searchResultTile).not.toBeNull();

            const unhover = stubElementHover(searchResultTile!);
            await userEvent.hover(searchResultTile!);
            await userEvent.click(await findByLabelText("Edit"), { skipHover: true });
            unhover();

            await waitFor(() => {
                expect(container.querySelector(".mx_RoomView_searchResultsPanel")).not.toBeInTheDocument();
            });
        });

        it("should switch rooms when edit is clicked on a search result for a different room", async () => {
            const room2 = new Room(`!roomswitchtest:example.org`, cli, "@alice:example.org");
            rooms.set(room2.roomId, room2);

            room.getMyMembership = vi.fn().mockReturnValue(KnownMembership.Join);

            const eventMapper = (obj: Partial<IEvent>) => new MatrixEvent(obj);

            const roomViewRef = createRef<RoomView>();
            const { container, getByText, findByLabelText } = await mountRoomView(roomViewRef);
            await waitFor(() => expect(roomViewRef.current).toBeTruthy());
            act(() =>
                roomViewRef.current!.setState({
                    search: {
                        searchId: 1,
                        roomId: room.roomId,
                        term: "search term",
                        scope: SearchScope.All,
                        promise: Promise.resolve({
                            results: [
                                SearchResult.fromJson(
                                    {
                                        rank: 1,
                                        result: {
                                            content: {
                                                body: "search term",
                                                msgtype: "m.text",
                                            },
                                            type: "m.room.message",
                                            event_id: "$eventId",
                                            sender: cli.getSafeUserId(),
                                            origin_server_ts: 123456789,
                                            room_id: room2.roomId,
                                        },
                                        context: {
                                            events_before: [],
                                            events_after: [],
                                            profile_info: {},
                                        },
                                    },
                                    eventMapper,
                                ),
                            ],
                            highlights: [],
                            count: 1,
                        }),
                        inProgress: false,
                        count: 1,
                    },
                }),
            );

            await waitFor(() => {
                expect(container.querySelector(".mx_RoomView_searchResultsPanel")).toBeVisible();
            });
            const prom = untilDispatch(Action.ViewRoom, defaultDispatcher);

            const searchResultTile = getByText("search term").closest(".mx_EventTile");
            expect(searchResultTile).not.toBeNull();

            const unhover = stubElementHover(searchResultTile!);
            await userEvent.hover(searchResultTile!);
            await userEvent.click(await findByLabelText("Edit"), { skipHover: true });
            unhover();

            await expect(prom).resolves.toEqual(expect.objectContaining({ room_id: room2.roomId }));
        });

        it("should pre-fill search field on FocusMessageSearch dispatch", async () => {
            room.getMyMembership = vi.fn().mockReturnValue(KnownMembership.Join);

            const roomViewRef = createRef<RoomView>();
            const { findByPlaceholderText } = await mountRoomView(roomViewRef);
            await waitFor(() => expect(roomViewRef.current).toBeTruthy());

            act(() =>
                defaultDispatcher.dispatch({
                    action: Action.FocusMessageSearch,
                    initialText: "search term",
                }),
            );

            await expect(findByPlaceholderText("Search messages…")).resolves.toHaveValue("search term");
        });
    });

    // Regression test for https://github.com/element-hq/element-web/issues/29072
    it("does not force a reload on sync unless the client is coming back online", async () => {
        cli.isInitialSyncComplete.mockReturnValue(false);

        const instance = await getRoomViewInstance();
        const onRoomViewUpdateMock = vi.fn();
        (instance as any).onRoomViewStoreUpdate = onRoomViewUpdateMock;

        act(() => {
            // As if a connectivity check happened (we are still offline)
            defaultDispatcher.dispatch({ action: "MatrixActions.sync" }, true);
            // ...so it still should not force a reload
            expect(onRoomViewUpdateMock).not.toHaveBeenCalledWith(true);
        });

        act(() => {
            // set us to online again
            cli.isInitialSyncComplete.mockReturnValue(true);
            defaultDispatcher.dispatch({ action: "MatrixActions.sync" }, true);
        });

        // It should now force a reload
        expect(onRoomViewUpdateMock).toHaveBeenCalledWith(true);
    });

    describe("handles Action.ComposerInsert", () => {
        it("redispatches an empty composerType with the current state", async () => {
            await mountRoomView();
            const promise = untilDispatch((payload) => {
                try {
                    expect(payload).toEqual({
                        action: Action.ComposerInsert,
                        text: "Hello world",
                        timelineRenderingType: TimelineRenderingType.Room,
                        composerType: ComposerType.Send,
                    });
                } catch {
                    return false;
                }
                return true;
            }, defaultDispatcher);
            defaultDispatcher.dispatch({
                action: Action.ComposerInsert,
                text: "Hello world",
                timelineRenderingType: TimelineRenderingType.Room,
            } satisfies ComposerInsertPayload);
            await promise;
        });
        it("ignores payloads with a timelineRenderingType != TimelineRenderingType.Thread", async () => {
            await mountRoomView();
            const promise = untilDispatch(
                (payload) => {
                    try {
                        expect(payload).toStrictEqual({
                            action: Action.ComposerInsert,
                            text: "Hello world",
                            timelineRenderingType: TimelineRenderingType.Thread,
                            composerType: ComposerType.Send,
                        });
                    } catch {
                        return false;
                    }
                    return true;
                },
                defaultDispatcher,
                500,
            );
            defaultDispatcher.dispatch({
                action: Action.ComposerInsert,
                text: "Hello world",
                composerType: ComposerType.Send,
                timelineRenderingType: TimelineRenderingType.Room,
                viaTest: true,
            } satisfies ComposerInsertPayload);
            await expect(promise).rejects.toThrow();
        });
    });

    it("should handle Action.ViewUser", async () => {
        await mountRoomView();
        vi.spyOn(stores.rightPanelStore, "setCards");
        const member = new User("@user:server");
        defaultDispatcher.dispatch(
            {
                action: Action.ViewUser,
                member,
            },
            true,
        );
        expect(stores.rightPanelStore.setCards).toHaveBeenCalledWith([
            { phase: RightPanelPhases.RoomSummary },
            { phase: RightPanelPhases.MemberList },
            { phase: RightPanelPhases.MemberInfo, state: { member } },
        ]);
    });

    it("should handle Action.ViewUser with push", async () => {
        await mountRoomView();
        vi.spyOn(stores.rightPanelStore, "pushCard");
        const member = new User("@user:server");
        defaultDispatcher.dispatch(
            {
                action: Action.ViewUser,
                member,
                push: true,
            },
            true,
        );
        expect(stores.rightPanelStore.pushCard).toHaveBeenCalledWith({
            phase: RightPanelPhases.MemberInfo,
            state: { member },
        });
    });

    it("should handle Action.View3pidInvite", async () => {
        await mountRoomView();
        vi.spyOn(stores.rightPanelStore, "showOrHidePhase");
        defaultDispatcher.dispatch(
            {
                action: Action.View3pidInvite,
            },
            true,
        );
        expect(stores.rightPanelStore.showOrHidePhase).toHaveBeenCalledWith("MemberList");
    });

    describe("chat effects", () => {
        const fireworksEvent = (): MatrixEvent =>
            mkEvent({
                event: true,
                room: room.roomId,
                user: "@other:example.org",
                type: "m.room.message",
                content: {
                    body: "sends fireworks 🎆",
                    msgtype: "m.emote",
                },
            });

        it("fires for a non-muted room even when the message doesn't bump the notification badge", async () => {
            // Regression test: a room whose notification settings (a global default like
            // "messages in group chats: off", or "Mentions & Keywords only") mean an ordinary
            // message never bumps the notification count used to be enough to silently suppress
            // chat effects entirely, even though the user is looking right at the room the
            // message landed in and isn't muted. See handleEffects's own comment for the full
            // reasoning.
            room.getUnreadNotificationCount = vi.fn().mockReturnValue(0);
            room.getRoomUnreadNotificationCount = vi.fn().mockReturnValue(0);

            const instance = await getRoomViewInstance();
            const dispatchSpy = vi.spyOn(defaultDispatcher, "dispatch");

            (instance as unknown as { handleEffects: (ev: MatrixEvent) => void }).handleEffects(fireworksEvent());

            expect(dispatchSpy).toHaveBeenCalledWith(expect.objectContaining({ action: "effects.fireworks" }));
        });

        it("does not fire for a muted room", async () => {
            cli.pushRules = {
                global: {
                    ...DEFAULT_PUSH_RULES.global,
                    override: [
                        ...(DEFAULT_PUSH_RULES.global!.override ?? []),
                        makePushRule(room.roomId, {
                            actions: [PushRuleActionName.DontNotify],
                            conditions: [{ kind: ConditionKind.EventMatch, key: "room_id", pattern: room.roomId }],
                        }),
                    ],
                },
            };

            const instance = await getRoomViewInstance();
            const dispatchSpy = vi.spyOn(defaultDispatcher, "dispatch");

            (instance as unknown as { handleEffects: (ev: MatrixEvent) => void }).handleEffects(fireworksEvent());

            expect(dispatchSpy).not.toHaveBeenCalledWith(expect.objectContaining({ action: "effects.fireworks" }));
        });
    });

    describe("when there is a RoomView", () => {
        const widget1Id = "widget1";
        const widget2Id = "widget2";
        const otherUserId = "@other:example.com";

        const addJitsiWidget = async (id: string, user: string, ts?: number): Promise<void> => {
            const widgetEvent = mkEvent({
                event: true,
                room: room.roomId,
                user,
                type: "im.vector.modular.widgets",
                content: {
                    id,
                    name: "Jitsi",
                    type: WidgetType.JITSI.preferred,
                    url: "https://example.com",
                },
                skey: id,
                ts,
            });
            await room.addLiveEvents([widgetEvent], { addToState: false });
            room.currentState.setStateEvents([widgetEvent]);
            cli.emit(RoomStateEvent.Events, widgetEvent, room.currentState, null);
            await flushPromises();
        };

        beforeEach(async () => {
            vi.spyOn(WidgetUtils, "setRoomWidget");
            const widgetStore = WidgetStore.instance;
            await setupAsyncStoreWithClient(widgetStore, cli);
            await getRoomViewInstance();
        });

        const itShouldNotRemoveTheLastWidget = (): void => {
            it("should not remove the last widget", (): void => {
                expect(WidgetUtils.setRoomWidget).not.toHaveBeenCalledWith(room.roomId, widget2Id);
            });
        };

        describe("and there is a Jitsi widget from another user", () => {
            beforeEach(async () => {
                await addJitsiWidget(widget1Id, otherUserId, 10_000);
            });

            describe("and the current user adds a Jitsi widget after 10s", () => {
                beforeEach(async () => {
                    await addJitsiWidget(widget2Id, cli.getSafeUserId(), 20_000);
                });

                it("the last Jitsi widget should be removed", () => {
                    expect(WidgetUtils.setRoomWidget).toHaveBeenCalledWith(cli, room.roomId, widget2Id);
                });
            });

            describe("and the current user adds a Jitsi widget after two minutes", () => {
                beforeEach(async () => {
                    await addJitsiWidget(widget2Id, cli.getSafeUserId(), 130_000);
                });

                itShouldNotRemoveTheLastWidget();
            });

            describe("and the current user adds a Jitsi widget without timestamp", () => {
                beforeEach(async () => {
                    await addJitsiWidget(widget2Id, cli.getSafeUserId());
                });

                itShouldNotRemoveTheLastWidget();
            });
        });

        describe("and there is a Jitsi widget from another user without timestamp", () => {
            beforeEach(async () => {
                await addJitsiWidget(widget1Id, otherUserId);
            });

            describe("and the current user adds a Jitsi widget", () => {
                beforeEach(async () => {
                    await addJitsiWidget(widget2Id, cli.getSafeUserId(), 10_000);
                });

                itShouldNotRemoveTheLastWidget();
            });
        });
    });

    it("should not change room when editing event in a room displayed in module", async () => {
        const room2 = new Room("!room2:example.org", cli, "@alice:example.org");
        rooms.set(room2.roomId, room2);
        room.getMyMembership = vi.fn().mockReturnValue(KnownMembership.Join);
        room2.getMyMembership = vi.fn().mockReturnValue(KnownMembership.Join);

        await mountRoomView();

        // Mock the spaceStore activeSpace and ModuleApi setup
        vi.spyOn(stores.spaceStore, "activeSpace", "get").mockReturnValue("space1");
        // Mock that room2 is displayed in a module
        ModuleApi.instance.extras.getVisibleRoomBySpaceKey("space1", () => [room2.roomId]);

        // Mock the roomViewStore method
        vi.spyOn(stores.roomViewStore, "isRoomDisplayedInModule").mockReturnValue(true);

        // Create an event in room2 to edit
        const eventInRoom2 = new MatrixEvent({
            type: "m.room.message",
            event_id: "$edit-event:example.org",
            room_id: room2.roomId,
            sender: "@alice:example.org",
            content: {
                body: "Original message",
                msgtype: "m.text",
            },
        });

        const dispatchSpy = vi.spyOn(defaultDispatcher, "dispatch");

        // Dispatch EditEvent for event in room2 (which is displayed in module)
        defaultDispatcher.dispatch({
            action: Action.EditEvent,
            event: eventInRoom2,
            timelineRenderingType: TimelineRenderingType.Room,
        });

        await flushPromises();

        // Should not dispatch ViewRoom action since room2 is displayed in module
        expect(dispatchSpy).not.toHaveBeenCalledWith(
            expect.objectContaining({
                action: Action.ViewRoom,
                room_id: room2.roomId,
            }),
        );
    });

    describe("with the new timeline", () => {
        beforeEach(() => {
            // Earlier describes leave SettingsStore.getValue spied with a narrow implementation
            // (this file deliberately avoids restoreAllMocks), which would hide the flag. Put the
            // real implementation back and layer the flag on top of it.
            if (vi.isMockFunction(SettingsStore.getValue)) vi.mocked(SettingsStore.getValue).mockRestore();
            const realGetValue = SettingsStore.getValue.bind(SettingsStore) as (...args: unknown[]) => unknown;
            vi.spyOn(SettingsStore, "getValue").mockImplementation(((name: string, ...rest: unknown[]) =>
                name === "feature_new_timeline" ? true : realGetValue(name, ...rest)) as typeof SettingsStore.getValue);
            room.getMyMembership = vi.fn().mockReturnValue(KnownMembership.Join);
            // The top-level beforeEach hides crypto, which leaves the room's encryption state
            // loading and neither timeline mounted; the timeline is the point here.
            vi.spyOn(cli, "getCrypto").mockReturnValue(crypto);
        });

        afterEach(() => {
            vi.mocked(SettingsStore.getValue).mockRestore();
        });

        it("mounts the new panel in place of the old timeline", async () => {
            await mountRoomView();

            expect(await screen.findByTestId("new-timeline-stub")).toBeInTheDocument();
            expect(document.querySelector(".mx_ScrollPanel")).toBeNull();
        });

        it("forwards the timeline's keyboard shortcuts to the new panel", async () => {
            const ref = createRef<RoomView>();
            await mountRoomView(ref);
            await screen.findByTestId("new-timeline-stub");
            const ev = new KeyboardEvent("keydown", { key: "PageUp" });

            ref.current!.handleScrollKey(ev);

            expect(newTimelinePanelHandle.handleScrollKey).toHaveBeenCalledWith(ev);
        });

        it("dismisses the read marker and jumps to the live end on escape", async () => {
            await mountRoomView();
            const stub = await screen.findByTestId("new-timeline-stub");

            fireEvent.keyDown(stub, { key: "Escape" });

            expect(newTimelinePanelHandle.forgetReadMarker).toHaveBeenCalled();
            expect(newTimelinePanelHandle.jumpToLiveTimeline).toHaveBeenCalled();
        });

        it("jumps to the oldest unread message on shift+page up", async () => {
            await mountRoomView();
            const stub = await screen.findByTestId("new-timeline-stub");

            fireEvent.keyDown(stub, { key: "PageUp", shiftKey: true });

            expect(newTimelinePanelHandle.jumpToReadMarker).toHaveBeenCalled();
        });

        it("passes a message asked for after opening to the new panel, and clears the scroll flag once told", async () => {
            const pinned = mkMessage({ room: room.roomId, user: "@alice:example.org", msg: "pinned", event: true });
            room.getUnfilteredTimelineSet().addLiveEvent(pinned, { addToState: false });
            await mountRoomView();
            await screen.findByTestId("new-timeline-stub");

            // As clicking a pinned message does.
            await act(() =>
                stores.roomViewStore.viewRoom({
                    action: Action.ViewRoom,
                    room_id: room.roomId,
                    event_id: pinned.getId(),
                    highlighted: true,
                    metricsTrigger: undefined,
                }),
            );
            await waitFor(() => expect(newTimelinePanelProps.current.highlightedEventId).toBe(pinned.getId()));
            expect(newTimelinePanelProps.current.eventScrollIntoView).toBe(true);

            // The panel reports the jump; RoomView clears the flag so the same message can be asked for again.
            await act(() => newTimelinePanelProps.current.onEventScrolledIntoView(pinned.getId()));

            await waitFor(() => expect(newTimelinePanelProps.current.eventScrollIntoView).toBe(false));
            expect(newTimelinePanelProps.current.highlightedEventId).toBe(pinned.getId());
        });

        describe("when a message is sent", () => {
            // The composer announces a send with a dispatch rather than by calling the timeline.
            const sendFrom = (timelineRenderingType: TimelineRenderingType): void => {
                defaultDispatcher.dispatch({ action: "scroll_to_bottom", timelineRenderingType }, true);
            };

            beforeEach(() => newTimelinePanelHandle.jumpToLiveTimeline.mockClear());

            it("scrolls the new timeline to the live end when the room composer sent it", async () => {
                await mountRoomView();
                await screen.findByTestId("new-timeline-stub");

                sendFrom(TimelineRenderingType.Room);

                expect(newTimelinePanelHandle.jumpToLiveTimeline).toHaveBeenCalledTimes(1);
            });

            it("leaves it alone when a thread composer sent it", async () => {
                await mountRoomView();
                await screen.findByTestId("new-timeline-stub");

                sendFrom(TimelineRenderingType.Thread);

                expect(newTimelinePanelHandle.jumpToLiveTimeline).not.toHaveBeenCalled();
            });
        });
    });
});
