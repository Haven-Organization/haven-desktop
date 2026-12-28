/*
 * Social Overlay - SocialRoomPage
 *
 * A profile or group shown as its Social page inside the regular room view, when the
 * "Social.openRoomsAsSocial" setting is on (see openAsSocial.ts and RoomView.tsx). The page is
 * SocialRoomView with its bar, whose buttons open the room view's own right panel: Chat shows the
 * room's timeline there, as it does in Social. Clicking a person opens their profile here when
 * they have one you've followed, and in Social otherwise; clicking another room opens it here.
 * The room's timeline isn't shown, so this marks the room read in its place: when it opens, and
 * as messages arrive while it's on screen. Only what the page's tab shows: on Posts and Media the
 * top-level posts, leaving replies unread for Posts & Replies' dot; on Posts & Replies everything. A post picked from Notifications or the threads list
 * opens in its thread here (focusEventId), rather than in the right panel.
 */

import React, { type JSX, useCallback, useContext, useEffect, useRef, useState } from "react";
import { KnownMembership, type MatrixEvent, type Room, RoomEvent } from "matrix-js-sdk/src/matrix";

import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { type ViewRoomPayload } from "../../../../element-web/apps/web/src/dispatcher/payloads/ViewRoomPayload";
import { SDKContext } from "../../../../element-web/apps/web/src/contexts/SDKContext";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { UPDATE_EVENT } from "../../../../element-web/apps/web/src/stores/AsyncStore";
import { RightPanelPhases } from "../../../../element-web/apps/web/src/stores/right-panel/RightPanelStorePhases";
import { doesRoomHaveUnreadMessages } from "../../../../element-web/apps/web/src/Unread";
import { clearRoomNotification, getMarkedUnreadState } from "../../../../element-web/apps/web/src/utils/notifications";
import { useDispatcher } from "../../../../element-web/apps/web/src/hooks/useDispatcher";
import { SOCIAL_HOME_ACTION } from "../homeAction";
import { resolveAndOpenPost } from "../components/SocialEventTile";
import { clearPendingFocusEvent, setPendingFocusEvent } from "../utils/pendingFocusEvent";
import { setPendingViewUserId } from "../utils/pendingViewUser";
import { markPostsRead } from "../utils/markPostsRead";
import { getActiveAttachmentDropTarget } from "../utils/activeAttachmentTarget";
import { useWindowFileDrop } from "../utils/useWindowFileDrop";
import { type RoomTab } from "../utils/roomTabs";
import { getProfileRoomLink } from "../utils/social-actions";
import { SocialRoomView } from "./SocialRoomView";

interface Props {
    room: Room;
    /** A post to open the thread of, from the room view's ViewRoom event_id. */
    focusEventId?: string;
}

function viewRoom(roomId: string): void {
    defaultDispatcher.dispatch<ViewRoomPayload>({
        action: Action.ViewRoom,
        room_id: roomId,
        forceTimeline: false,
        metricsTrigger: undefined,
    });
}

export function SocialRoomPage({ room, focusEventId }: Props): JSX.Element {
    const client = useMatrixClientContext();
    const { rightPanelStore } = useContext(SDKContext);
    const scrollRef = useRef<HTMLElement>(null);
    const [tab, setTab] = useState<RoomTab>("posts");
    // A file dropped anywhere on the window goes to the page's composer, as in the Social app.
    // RoomView leaves out its own drop target for a Social page.
    const isDraggingFile = useWindowFileDrop();

    // SocialRoomView opens the thread of the post left in pendingFocusEvent when it mounts, and
    // again each time focusToken changes. Clear it on each room change, before SocialRoomView's
    // effects run, so a post opened on an earlier visit doesn't open again.
    const [focusToken, setFocusToken] = useState(0);
    const shownRoomId = useRef<string | null>(null);
    if (shownRoomId.current !== room.roomId) {
        shownRoomId.current = room.roomId;
        clearPendingFocusEvent();
    }
    const lastFocus = useRef<{ eventId: string; at: number } | null>(null);
    const focusPost = useCallback(
        (eventId: string): void => {
            // The prop change and the ViewRoom dispatch can both bring the same post.
            const now = Date.now();
            if (lastFocus.current?.eventId === eventId && now - lastFocus.current.at < 1000) return;
            lastFocus.current = { eventId, at: now };
            resolveAndOpenPost(client, room.roomId, eventId, undefined, (event, eventRoom) => {
                if (eventRoom.roomId !== room.roomId) return;
                setPendingFocusEvent(event);
                setFocusToken((t) => t + 1);
            });
        },
        [client, room.roomId],
    );
    useEffect(() => {
        if (focusEventId) focusPost(focusEventId);
    }, [focusEventId, focusPost]);
    // Picking the same post again (after closing its thread) doesn't change focusEventId.
    useDispatcher(defaultDispatcher, (payload) => {
        if (payload.action !== Action.ViewRoom) return;
        const { room_id: roomId, event_id: eventId } = payload as ViewRoomPayload;
        if (roomId === room.roomId && eventId && eventId === focusEventId) focusPost(eventId);
    });

    useEffect(() => {
        let timer: number | undefined;
        const withReplies = tab === "replies";
        const markRead = (): void => {
            if (document.hidden || !document.hasFocus()) return;
            window.clearTimeout(timer);
            timer = window.setTimeout(() => {
                if (!doesRoomHaveUnreadMessages(room, withReplies) && !getMarkedUnreadState(room)) return;
                (withReplies ? clearRoomNotification(room, client) : markPostsRead(room, client)).catch(() => {});
            }, 500);
        };
        const onTimeline = (
            _event: MatrixEvent,
            eventRoom: Room | undefined,
            _toStart: boolean | undefined,
            _removed: boolean,
            data: { liveEvent?: boolean },
        ): void => {
            if (eventRoom?.roomId === room.roomId && data.liveEvent) markRead();
        };
        markRead();
        client.on(RoomEvent.Timeline, onTimeline);
        window.addEventListener("focus", markRead);
        document.addEventListener("visibilitychange", markRead);
        return () => {
            window.clearTimeout(timer);
            client.off(RoomEvent.Timeline, onTimeline);
            window.removeEventListener("focus", markRead);
            document.removeEventListener("visibilitychange", markRead);
        };
    }, [client, room, tab]);

    const currentPhase = useCallback(
        (): RightPanelPhases | null =>
            rightPanelStore.isOpenForRoom(room.roomId)
                ? (rightPanelStore.currentCardForRoom(room.roomId)?.phase ?? null)
                : null,
        [rightPanelStore, room.roomId],
    );
    const [openPhase, setOpenPhase] = useState(currentPhase);
    useEffect(() => {
        const update = (): void => setOpenPhase(currentPhase());
        update();
        rightPanelStore.on(UPDATE_EVENT, update);
        return () => {
            rightPanelStore.off(UPDATE_EVENT, update);
        };
    }, [rightPanelStore, currentPhase]);

    // Pressing a bar button for the card already open closes the panel, as in the room header.
    const openRoomPanel = useCallback(
        (target: Room, phase: RightPanelPhases, state: Record<string, unknown> = {}): void => {
            if (target.roomId === room.roomId && currentPhase() === phase) {
                rightPanelStore.hide(room.roomId);
                return;
            }
            rightPanelStore.setCards([{ phase, state }], true, target.roomId);
        },
        [rightPanelStore, room.roomId, currentPhase],
    );

    const openUserPanel = useCallback(
        (userId: string, target: Room): void => {
            const member = target.getMember(userId);
            if (member) openRoomPanel(target, RightPanelPhases.MemberInfo, { member });
        },
        [openRoomPanel],
    );

    const viewUser = useCallback(
        (userId: string): void => {
            void getProfileRoomLink(client, userId)
                .catch(() => null)
                .then((profileRoomId) => {
                    if (profileRoomId && client.getRoom(profileRoomId)?.getMyMembership() === KnownMembership.Join) {
                        viewRoom(profileRoomId);
                        return;
                    }
                    // Social works out what to show for anyone else: a preview, or a notice.
                    setPendingViewUserId(userId);
                    defaultDispatcher.dispatch({ action: SOCIAL_HOME_ACTION }, true);
                });
        },
        [client],
    );

    // The overlay sits beside the scrolling page, not in it, so it stays over the whole view; the
    // room body around it (mx_RoomView_body, a size container) is what it's placed in.
    return (
        <>
            <main className="social_Content social_RoomPage" ref={scrollRef}>
                <SocialRoomView
                    key={room.roomId}
                    room={room}
                    onViewUser={viewUser}
                    onOpenUserPanel={openUserPanel}
                    onOpenRoomPanel={openRoomPanel}
                    openPanelPhase={openPhase}
                    notificationsOpen={openPhase === RightPanelPhases.NotificationPanel}
                    onToggleNotifications={() => openRoomPanel(room, RightPanelPhases.NotificationPanel)}
                    onRoomClick={viewRoom}
                    scrollContainerRef={scrollRef}
                    focusEventToken={focusToken}
                    onTabChange={setTab}
                    autoFocusComposer
                    writesUrl={false}
                />
            </main>
            {isDraggingFile && getActiveAttachmentDropTarget() && (
                <div className="social_DropOverlay">
                    <div className="social_DropOverlay_label">Drop file to attach</div>
                </div>
            )}
        </>
    );
}
