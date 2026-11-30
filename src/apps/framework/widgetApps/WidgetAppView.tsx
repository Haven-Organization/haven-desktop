/*
 * Haven apps framework - a widget opened as an app
 *
 * The page a widget app opens: the widget, full-width, in the room the user chose for it (so it
 * reads and sends there, whichever room they last looked at) or without one, with a dropdown for
 * that in the header. See widgetApps.ts for what a widget app is.
 *
 * When it can't run in its room, the page says why instead, with what can be done about it:
 *  - the room doesn't have the widget any more: adding it back, for a user allowed to;
 *  - the user left the room (or was removed from it);
 *  - the room was upgraded, and widgets don't move to the new room.
 * Each also offers another room, or none.
 */

import React, {
    type JSX,
    useCallback,
    useEffect,
    useMemo,
    useReducer,
    useRef,
    useState,
    useSyncExternalStore,
} from "react";
import { ClientEvent, KnownMembership, type MatrixClient, RoomEvent, RoomStateEvent } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";
import { PopOutIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import AppTile from "../../../../element-web/apps/web/src/components/views/elements/AppTile";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import WidgetAvatar from "../../../../element-web/apps/web/src/components/views/avatars/WidgetAvatar";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { type ViewRoomPayload } from "../../../../element-web/apps/web/src/dispatcher/payloads/ViewRoomPayload";
import WidgetUtils from "../../../../element-web/apps/web/src/utils/WidgetUtils";
import { WidgetPopoutStore } from "../widgetPopout/WidgetPopoutStore";
import { showPopoutRefusedDialog } from "../widgetPopout/WidgetPoppedOut";
import { useAppSettings } from "../appSettings";
import { confirmRemoveFromApps } from "../removeFromApps";
import { AppPageOptionsMenu } from "../components/AppPageOptionsMenu";
import {
    canAddWidgetToRoom,
    findWidgetApp,
    noteWidgetAppOpen,
    useWidgetAppEntries,
    type WidgetAppEntry,
} from "./widgetApps";
import { chooseRoomForWidget, confirmAddWidgetToRoom, setWidgetRoom } from "./manageWidget";
import { acceptWidgetUpdate, ignoreWidgetUpdate, widgetUpdateToAsk, type WidgetUpdate } from "./widgetUpdates";
import { getWidgetAppStatus, type WidgetAppStatus } from "./widgetAppStatus";
import { widgetAppName } from "./widgetAppName";
import { widgetToRun } from "./runningWidget";
import { WidgetRoomMenu } from "./WidgetRoomMenu";
import { needsRoom, originOf } from "./widgetTemplate";

/** Renders again as rooms' widgets and the user's membership change. */
function useRoomChanges(client: MatrixClient): void {
    const [, changed] = useReducer((n: number) => n + 1, 0);
    useEffect(() => {
        const onState = (ev: { getType(): string }): void => {
            if (
                ev.getType().endsWith("widget") ||
                ev.getType().endsWith("widgets") ||
                ev.getType() === "m.room.tombstone"
            ) {
                changed();
            }
        };
        client.on(RoomStateEvent.Events, onState);
        client.on(RoomEvent.MyMembership, changed);
        client.on(ClientEvent.Room, changed);
        return () => {
            client.removeListener(RoomStateEvent.Events, onState);
            client.removeListener(RoomEvent.MyMembership, changed);
            client.removeListener(ClientEvent.Room, changed);
        };
    }, [client]);
}

function viewRoom(roomId: string): void {
    defaultDispatcher.dispatch<ViewRoomPayload>({
        action: Action.ViewRoom,
        room_id: roomId,
        metricsTrigger: undefined,
    });
}

interface UnavailableProps {
    client: MatrixClient;
    status: Exclude<WidgetAppStatus, { kind: "available" }>;
    entry: WidgetAppEntry;
    widgetName: string;
}

function Unavailable({ client, status, entry, widgetName }: UnavailableProps): JSX.Element {
    const roomName = ("room" in status && status.room?.name) || entry.linked?.roomName || "its room";
    let title: string;
    let text: string;
    let action: { label: string; onClick: () => void } | undefined;
    switch (status.kind) {
        case "needsRoom":
            title = "This widget needs a room";
            text = `${widgetName} only works in a room. Choose one for it.`;
            break;
        case "removed": {
            const { room, removedBy } = status;
            title = "This widget was removed";
            text =
                removedBy === client.getUserId()
                    ? `You removed ${widgetName} from ${roomName}.`
                    : removedBy
                      ? `${room.getMember(removedBy)?.name ?? removedBy} removed ${widgetName} from ${roomName}.`
                      : `${roomName} doesn't have ${widgetName} any more.`;
            if (canAddWidgetToRoom(client, room, entry)) {
                action = { label: "Add it back", onClick: () => void confirmAddWidgetToRoom(client, room, entry) };
            }
            break;
        }
        case "upgraded": {
            const { newRoomId } = status;
            title = "This room was upgraded";
            text = `${roomName} moved to a new room, and its widgets don't move with it.`;
            action = { label: "Go to the new room", onClick: () => viewRoom(newRoomId) };
            break;
        }
        case "left":
            title = "You're not in this room";
            text = `${widgetName} runs in ${roomName}, and you're no longer a member there.`;
            break;
    }

    return (
        <div className="haven_WidgetAppView_unavailable">
            <h2>{title}</h2>
            <p>{text}</p>
            <div className="haven_WidgetAppView_unavailableButtons">
                {action && (
                    <AccessibleButton kind="primary" onClick={action.onClick}>
                        {action.label}
                    </AccessibleButton>
                )}
                <AccessibleButton
                    kind={action ? "primary_outline" : "primary"}
                    onClick={() => void chooseRoomForWidget(client, entry)}
                >
                    Choose a room
                </AccessibleButton>
                {status.kind !== "needsRoom" && !needsRoom(entry.content) && (
                    <AccessibleButton kind="primary_outline" onClick={() => void setWidgetRoom(client, entry.id, null)}>
                        Use without a room
                    </AccessibleButton>
                )}
            </div>
        </div>
    );
}

/** Asks about a change to the widget that the user's adding it doesn't cover (widgetUpdates.ts). */
function UpdateNotice({
    client,
    entry,
    update,
}: {
    client: MatrixClient;
    entry: WidgetAppEntry;
    update: WidgetUpdate;
}): JSX.Element {
    const [busy, setBusy] = useState(false);
    const run = (change: Promise<void>): void => {
        setBusy(true);
        change.catch((e) => logger.warn("Couldn't update a widget app", e)).finally(() => setBusy(false));
    };
    const site = originOf(update.content.url);
    return (
        <div className="haven_WidgetAppView_update" role="status">
            <span>
                {update.sender} changed this widget in {update.roomName}.
                {site && site !== originOf(entry.content.url) && ` It would be loaded from ${site}.`}
            </span>
            <AccessibleButton
                kind="primary_outline"
                disabled={busy}
                onClick={() => run(acceptWidgetUpdate(client, entry, update))}
            >
                Use the new version
            </AccessibleButton>
            <AccessibleButton
                kind="secondary"
                disabled={busy}
                onClick={() => run(ignoreWidgetUpdate(client, entry, update))}
            >
                Ignore
            </AccessibleButton>
        </div>
    );
}

/**
 * Pops the widget out into its own window, as the pop-out button on a room's widget does
 * (WidgetPopoutStore.ts). The tile runs it, so the window stays connected to the client while the
 * user goes to other apps and rooms, and the tile shows where the widget went meanwhile. The
 * widget loads again in the new window: a browser can't move a running frame into another window.
 */
function PopOutButton({ uid, tile }: { uid: string; tile: React.RefObject<AppTile | null> }): JSX.Element {
    const store = WidgetPopoutStore.instance;
    const poppedOut = useSyncExternalStore(
        (onChange) => store.subscribe(onChange),
        () => store.isPoppedOut(uid),
    );
    const label = poppedOut ? "Show window" : "Pop out";
    return (
        <AccessibleButton
            className="haven_WidgetAppView_headerButton"
            title={label}
            aria-label={label}
            onClick={() => (poppedOut ? store.focus(uid) : tile.current?.havenPopOutClick())}
        >
            <PopOutIcon width="20px" height="20px" />
        </AccessibleButton>
    );
}

interface Props {
    appId: string;
}

export function WidgetAppView({ appId }: Props): JSX.Element | null {
    const client = useMatrixClientContext();
    useWidgetAppEntries(client); // Re-render when the user's widgets change,
    useAppSettings(client, appId); // the room they run in does,
    useRoomChanges(client); // or what's in their rooms does.
    const entry = findWidgetApp(client, appId);
    const tile = useRef<AppTile>(null);

    useEffect(() => {
        noteWidgetAppOpen(appId);
        return () => noteWidgetAppOpen(null);
    }, [appId]);

    // Removed from Apps on another device: nothing left to show. (Removing it on this one leaves
    // the page before the list changes; see removeWidgetApp.)
    const gone = !entry;
    useEffect(() => {
        if (gone) defaultDispatcher.dispatch({ action: Action.ViewHomePage });
    }, [gone]);

    const status = entry && getWidgetAppStatus(client, entry);
    const room = status?.kind === "available" ? status.room : null;
    const roomId = room?.roomId ?? null;
    // The same widget for as long as nothing about it changes: a new one would load it again.
    const contentKey = JSON.stringify(entry?.content);
    const userId = client.getSafeUserId();
    const app = useMemo(
        () => (entry ? widgetToRun(entry, roomId, userId) : undefined),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [appId, contentKey, roomId, userId],
    );
    const onRemove = useCallback(() => {
        if (entry) void confirmRemoveFromApps(client, entry.id, widgetAppName(entry));
    }, [client, entry]);

    if (!entry || !app || !status) return null;

    const widgetName = widgetAppName(entry);
    const update = widgetUpdateToAsk(client, entry);
    const goTo = room ?? (entry.linked ? client.getRoom(entry.linked.roomId) : null);
    const uid = WidgetUtils.getWidgetUid(app);

    return (
        <div className="haven_WidgetAppView">
            <div className="haven_WidgetAppView_header">
                <WidgetAvatar app={app} size="24px" />
                <h1 className="haven_WidgetAppView_title">{widgetName}</h1>
                <div className="haven_WidgetAppView_headerButtons">
                    <WidgetRoomMenu client={client} entry={entry} />
                    {status.kind === "available" && <PopOutButton key={uid} uid={uid} tile={tile} />}
                    <AppPageOptionsMenu
                        roomId={goTo?.roomId}
                        roomName={goTo?.getMyMembership() === KnownMembership.Join ? goTo.name : null}
                        onRemove={entry.bundled ? undefined : onRemove}
                    />
                </div>
            </div>
            {update && <UpdateNotice client={client} entry={entry} update={update} />}
            <div className="haven_WidgetAppView_body">
                {status.kind === "available" ? (
                    <AppTile
                        key={`${uid} ${app.url}`}
                        ref={tile}
                        app={app}
                        fullWidth
                        showMenubar={false}
                        room={room ?? undefined}
                        userWidget={!room}
                        userId={userId}
                        creatorUserId={userId}
                        widgetPageTitle={WidgetUtils.getWidgetDataTitle(app)}
                        waitForIframeLoad={app.waitForIframeLoad ?? true}
                        havenOnPopoutRefused={showPopoutRefusedDialog}
                    />
                ) : (
                    <Unavailable client={client} status={status} entry={entry} widgetName={widgetName} />
                )}
            </div>
        </div>
    );
}
