/*
 * Social Overlay - the bar along the top of a profile or group page (SocialRoomView), made to
 * match a room's own header (RoomHeader.tsx), whose classes it uses: a round Back button on the left, and Chat,
 * Notifications and room info on the right, in the room header's order. Chat opens the room's chat
 * in the right panel, the way a call's chat does. Once the page's own banner and name scroll out
 * of view, the bar shows the room's avatar, name, topic and banner, as the room header does.
 */

import React, { type JSX, useContext } from "react";
import { type Room } from "matrix-js-sdk/src/matrix";
import { IconButton, Text, Tooltip } from "@vector-im/compound-web";
import ChatIcon from "@vector-im/compound-design-tokens/assets/web/icons/chat-solid";
import RoomInfoIcon from "@vector-im/compound-design-tokens/assets/web/icons/info-solid";
import ArrowLeftIcon from "@vector-im/compound-design-tokens/assets/web/icons/arrow-left";
import { Box, Flex } from "@element-hq/web-shared-components";
import classNames from "classnames";

import { SDKContext } from "../../../../element-web/apps/web/src/contexts/SDKContext";
import { RightPanelPhases } from "../../../../element-web/apps/web/src/stores/right-panel/RightPanelStorePhases";
import { useEventEmitterState } from "../../../../element-web/apps/web/src/hooks/useEventEmitter";
import { NotificationStateEvents } from "../../../../element-web/apps/web/src/stores/notifications/NotificationState";
import { NotificationLevel } from "../../../../element-web/apps/web/src/stores/notifications/NotificationLevel";
import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { useRoomName } from "../../../../element-web/apps/web/src/hooks/useRoomName";
import { useTopic } from "../../../../element-web/apps/web/src/hooks/room/useTopic";
import { topicToHtml } from "../../../../element-web/apps/web/src/HtmlUtils";
import RoomAvatar from "../../../../element-web/apps/web/src/components/views/avatars/RoomAvatar";
import { useRoomFormattedNameHtml } from "../../framework/formattedDisplayName/formattedRoomName";
import { useRoomBanner } from "../utils/useRoomBanner";
import { NotificationsButton } from "./NotificationsButton";

interface Props {
    room: Room;
    onBack?: () => void;
    /** Whether the page's own banner and name are out of view, so the bar shows them instead. */
    collapsed: boolean;
    /** Whether the page's banner is behind the bar, so the bar is see-through to show it. */
    overBanner?: boolean;
    /** The right panel card open for this room, if any. */
    openPhase: RightPanelPhases | null;
    notificationsOpen: boolean;
    onToggleNotifications: () => void;
    onOpenRoomPanel: (room: Room, phase: RightPanelPhases) => void;
}

/** The round Back button on a Social page's bar (this one and SocialPostView's). */
export function SocialBackButton({ onClick }: { onClick: () => void }): JSX.Element {
    return (
        <Tooltip label="Back">
            <IconButton aria-label="Back" onClick={onClick} className="social_BackIconBtn">
                <ArrowLeftIcon />
            </IconButton>
        </Tooltip>
    );
}

/** Whether the room has unread messages, for the Chat button's dot (as VideoRoomChatButton). */
function useHasUnread(room: Room): boolean {
    const sdkContext = useContext(SDKContext);
    const state = sdkContext.roomNotificationStateStore.getRoomState(room);
    const level = useEventEmitterState(state, NotificationStateEvents.Update, () => state?.level);
    return (
        level === NotificationLevel.Activity ||
        level === NotificationLevel.Notification ||
        level === NotificationLevel.Highlight
    );
}

export function SocialRoomBar({
    room,
    onBack,
    collapsed,
    overBanner,
    openPhase,
    notificationsOpen,
    onToggleNotifications,
    onOpenRoomPanel,
}: Props): JSX.Element {
    const sdkContext = useContext(SDKContext);
    const showBanner = useSettingValue("Haven.showRoomBannerInTimelineHeader");
    const bannerHttpUrl = useRoomBanner(sdkContext.client!, room);
    const roomName = useRoomName(room);
    const roomNameHtml = useRoomFormattedNameHtml(room, roomName);
    const topic = useTopic(room);
    const hasUnread = useHasUnread(room);

    const toggled = (phase: RightPanelPhases): string | undefined =>
        openPhase === phase ? "mx_RoomHeader_toggled" : undefined;

    return (
        <Flex
            as="header"
            align="center"
            gap="var(--cpd-space-3x)"
            className={classNames("mx_RoomHeader light-panel social_RoomBar", {
                "social_RoomBar--collapsed": collapsed,
                "social_RoomBar--overBanner": overBanner,
            })}
        >
            {collapsed && showBanner && bannerHttpUrl && (
                <>
                    <img src={bannerHttpUrl} className="mx_RoomHeader_banner" alt="" aria-hidden />
                    <div className="mx_RoomHeader_bannerScrim" aria-hidden />
                </>
            )}
            {onBack && <SocialBackButton onClick={onBack} />}
            {collapsed ? (
                <button
                    type="button"
                    className="mx_RoomHeader_infoWrapper"
                    aria-label="Room info"
                    onClick={() => onOpenRoomPanel(room, RightPanelPhases.RoomSummary)}
                >
                    <RoomAvatar room={room} size="40px" tabIndex={-1} />
                    <Box flex="1" className="mx_RoomHeader_info">
                        <Text as="div" size="lg" weight="semibold" dir="auto" className="mx_RoomHeader_heading">
                            {roomNameHtml ? (
                                <span
                                    className="mx_RoomHeader_truncated mx_lineClamp"
                                    aria-label={roomName}
                                    dangerouslySetInnerHTML={{ __html: roomNameHtml }}
                                />
                            ) : (
                                <span className="mx_RoomHeader_truncated mx_lineClamp">{roomName}</span>
                            )}
                        </Text>
                        {topic?.text && (
                            <Text
                                as="div"
                                size="sm"
                                weight="regular"
                                dir="auto"
                                title={topic.text}
                                className="mx_RoomHeader_topic mx_RoomHeader_truncated mx_lineClamp"
                            >
                                {topicToHtml(topic.text, topic.html)}
                            </Text>
                        )}
                    </Box>
                </button>
            ) : (
                <div className="social_RoomBar_spacer" />
            )}

            <Tooltip label="Chat">
                <IconButton
                    aria-label="Chat"
                    indicator={hasUnread ? "default" : undefined}
                    onClick={(e) => {
                        e.stopPropagation();
                        onOpenRoomPanel(room, RightPanelPhases.Timeline);
                    }}
                >
                    <ChatIcon className={toggled(RightPanelPhases.Timeline)} />
                </IconButton>
            </Tooltip>
            <NotificationsButton onToggle={onToggleNotifications} inline active={notificationsOpen} />
            <Tooltip label="Room info">
                <IconButton
                    aria-label="Room info"
                    onClick={(e) => {
                        e.stopPropagation();
                        onOpenRoomPanel(room, RightPanelPhases.RoomSummary);
                    }}
                >
                    <RoomInfoIcon className={toggled(RightPanelPhases.RoomSummary)} />
                </IconButton>
            </Tooltip>
        </Flex>
    );
}
