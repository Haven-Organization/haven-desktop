/*
 * Haven apps framework - widgets added to the user's apps
 *
 * A user can add any widget in a room they're in to their apps, so it opens full-width from the
 * apps picker or the space bar like a built-in app. The app is the widget itself, not the room's
 * copy of it: its URL without what's particular to a room (widgetTemplate.ts), filled in when it's
 * loaded with the room the user chose for it (appSettings.ts), or none. Widgets the host bundles
 * (bundledApps.ts) work the same way.
 *
 * A room is one that has the widget, or one where the user may add it, which puts a copy there for
 * everyone in it. The copy the app was added from is followed for changes (widgetUpdates.ts).
 *
 * Before this, an app was a link to a room's widget (OLD_WIDGET_APPS_EVENT_TYPE). Until the list is
 * first changed it's made from those links, which keep their ids (so their pins stay) and rooms.
 */

import { type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";

import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { setAppPinned } from "../pinnedApps";
import { changeAccountData, readAccountData, useAccountData } from "../accountData";
import { clearAppSettings, getAppSettings } from "../appSettings";
import { getBundledWidgets } from "../bundledApps";
import { usesRoomId, widgetIdentity, widgetTemplate } from "./widgetTemplate";

export const WIDGET_APPS_EVENT_TYPE = "software.haven.apps.widgets";
export const OLD_WIDGET_APPS_EVENT_TYPE = "software.haven.widget_apps";

/** The widget state event type Element reads, and so the one that decides whether a widget is there. */
export const LEGACY_WIDGET_TYPE = "im.vector.modular.widgets";
/** The newer type some bridges also write. Element doesn't read it. */
export const WIDGET_TYPE = "m.widget";
export const WIDGET_STATE_TYPES = [LEGACY_WIDGET_TYPE, WIDGET_TYPE];

export interface WidgetAppEntry {
    /** The app's id: what it's pinned under. */
    id: string;
    /** The widget, as a room's state would have it, with its URL as a template (widgetTemplate.ts). */
    content: Record<string, unknown>;
    /** Who set the copy it was added from, when last followed. */
    sender?: string;
    /** The copy it was added from, which is followed for changes. */
    linked?: { roomId: string; widgetId: string; roomName?: string };
    /** The state event types the copy was set under, which adding the widget to a room writes too. */
    stateTypes?: string[];
    /** The room it runs in when the user hasn't chosen. */
    defaultRoomId?: string;
    /** Bundled by the host, not added by the user. */
    bundled?: boolean;
    /** Bundled, and may ask to act as the user in worlds (worldRelay/relay.ts). Only ever from the host's config. */
    worldRelay?: true;
    /**
     * Bundled, and run from Haven's own copy of a bridge's widget (bundledApps.ts): the widget's
     * name. Only ever from the host's config.
     */
    bridgeWidget?: string;
    /** The bridge's own page for a bridge widget, which copies of it in rooms are. */
    hostedUrl?: string;
    /**
     * Added on purpose from a room as the widget itself, though the host bundles it, so it's shown
     * beside the bundled app instead of merged into it (getBundledDuplicates): it runs from the
     * bridge's own server, for trying a bridge's changes without rebuilding Haven.
     */
    keepSeparate?: true;
}

const str = (value: unknown): string | undefined => (typeof value === "string" && value ? value : undefined);

function contentFrom(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const content = value as Record<string, unknown>;
    if (typeof content.url !== "string") return undefined;
    return { ...content, url: widgetTemplate(content.url) };
}

function entryFrom(value: unknown): WidgetAppEntry | undefined {
    if (!value || typeof value !== "object") return undefined;
    const e = value as Record<string, unknown>;
    const id = str(e.id);
    const content = contentFrom(e.content);
    if (!id || !content) return undefined;
    const linked = e.linked as Record<string, unknown> | undefined;
    const roomId = str(linked?.room_id);
    const widgetId = str(linked?.widget_id);
    return {
        id,
        content,
        sender: str(e.sender),
        linked: roomId && widgetId ? { roomId, widgetId, roomName: str(linked?.room_name) } : undefined,
        stateTypes: Array.isArray(e.state_types)
            ? e.state_types.filter((t): t is string => WIDGET_STATE_TYPES.includes(t))
            : undefined,
        defaultRoomId: str(e.default_room_id),
        ...(e.keep_separate === true ? { keepSeparate: true as const } : {}),
    };
}

function stored(entry: WidgetAppEntry): Record<string, unknown> {
    const { linked } = entry;
    return {
        id: entry.id,
        content: entry.content,
        sender: entry.sender,
        linked: linked && { room_id: linked.roomId, widget_id: linked.widgetId, room_name: linked.roomName },
        state_types: entry.stateTypes,
        default_room_id: entry.defaultRoomId,
        keep_separate: entry.keepSeparate,
    };
}

/** An old link, as it's stored now. */
function migrated(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== "object") return undefined;
    const e = value as Record<string, unknown>;
    if (typeof e.room_id !== "string" || typeof e.widget_id !== "string") return undefined;
    const { room_id, widget_id } = e;
    return {
        id: `widget:${room_id}/${widget_id}`,
        content: e.content,
        sender: e.sender,
        linked: { room_id, widget_id, room_name: e.room_name },
        state_types: e.state_types,
        default_room_id: room_id,
    };
}

/** A stored widget with its URL as a template, so that's how it's stored the next time the list is. */
function withTemplate(value: unknown): unknown {
    const content = contentFrom((value as { content?: unknown } | null)?.content);
    return content ? { ...(value as object), content } : value;
}

/** The stored list: as it is, or made from the old links when there's none yet. */
function storedWidgets(client: MatrixClient, content: Record<string, unknown> | undefined): unknown[] {
    if (Array.isArray(content?.widgets)) return content.widgets.map(withTemplate);
    const old = readAccountData(client, OLD_WIDGET_APPS_EVENT_TYPE)?.widgets;
    return Array.isArray(old) ? old.map(migrated).filter(Boolean).map(withTemplate) : [];
}

/** The id a widget is added under: the same for every copy of it. */
export async function newWidgetAppId(url: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(widgetTemplate(url)));
    const hex = Array.from(new Uint8Array(digest).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
    return `widget:${hex}`;
}

/** The dispatcher action that opens a widget app (and its MatrixChat page_type while open). */
export function widgetAppHomeAction(appId: string): string {
    return `haven_view_widget_app:${appId}`;
}

/** The widgets the user added, in the order they added them. */
export function getWidgetAppEntries(client: MatrixClient): WidgetAppEntry[] {
    return storedWidgets(client, readAccountData(client, WIDGET_APPS_EVENT_TYPE))
        .map(entryFrom)
        .filter((entry): entry is WidgetAppEntry => !!entry);
}

/** The widget app with this id, added or bundled, if it is one. */
export function findWidgetApp(client: MatrixClient, appId: string): WidgetAppEntry | undefined {
    return getWidgetAppEntries(client).find((e) => e.id === appId) ?? getBundledWidgets().find((e) => e.id === appId);
}

/** The app for a room's widget, if there is one. */
export function findWidgetAppFor(
    entries: WidgetAppEntry[],
    widget: { roomId: string; widgetId: string; url: string },
): WidgetAppEntry | undefined {
    const identity = widgetIdentity(widget.url);
    return entries.find(
        (e) =>
            isSameWidget(e, identity) || (e.linked?.roomId === widget.roomId && e.linked.widgetId === widget.widgetId),
    );
}

/** Whether the app is the widget with this identity (widgetIdentity). */
export function isSameWidget(entry: WidgetAppEntry, identity: string): boolean {
    const urls = [entry.content.url, entry.hostedUrl];
    return urls.some((url) => typeof url === "string" && widgetIdentity(url) === identity);
}

/** The room a widget app runs in, or null when it runs without one. */
export function widgetAppRoomId(client: MatrixClient, entry: WidgetAppEntry): string | null {
    const { roomId } = getAppSettings(client, entry.id);
    return roomId !== undefined ? roomId : (entry.defaultRoomId ?? null);
}

/** A widget's current state event in the room (the type Element reads), if it has one at all. */
export function getWidgetStateEvent(room: Room, widgetId: string): MatrixEvent | null {
    return room.currentState.getStateEvents(LEGACY_WIDGET_TYPE, widgetId) ?? null;
}

/** Whether the room currently has the widget: a removed widget's state is left empty. */
export function isWidgetPresent(room: Room, widgetId: string): boolean {
    return !!getWidgetStateEvent(room, widgetId)?.getContent()?.url;
}

/** The room's copy of the widget, if it has one. */
export function findWidgetInRoom(room: Room, entry: WidgetAppEntry): MatrixEvent | undefined {
    const events = room.currentState.getStateEvents(LEGACY_WIDGET_TYPE);
    return events.find((ev) => {
        const url = ev.getContent()?.url;
        if (typeof url !== "string" || !url) return false;
        return (
            widgetTemplate(url) === entry.content.url ||
            (entry.linked?.roomId === room.roomId && entry.linked.widgetId === ev.getStateKey())
        );
    });
}

/** The widget's content in a room's state, as an entry keeps it. */
export function contentOfStateEvent(ev: MatrixEvent): Record<string, unknown> | undefined {
    return contentFrom(ev.getContent());
}

const hasId = (value: unknown, id: string): boolean => (value as { id?: unknown } | null)?.id === id;

function changeWidgets(client: MatrixClient, change: (widgets: unknown[]) => unknown[]): Promise<void> {
    return changeAccountData(client, WIDGET_APPS_EVENT_TYPE, (content) => {
        const widgets = storedWidgets(client, content);
        const next = change(widgets);
        return next === widgets ? undefined : { ...content, widgets: next };
    });
}

/** Adds the room's widget to the user's apps, and pins it to the space bar. */
export async function addWidgetApp(
    client: MatrixClient,
    room: Room,
    widgetId: string,
    keepSeparate = false,
): Promise<void> {
    const ev = getWidgetStateEvent(room, widgetId);
    const content = ev ? contentOfStateEvent(ev) : undefined;
    if (!ev || !content?.url) throw new Error(`Room ${room.roomId} has no widget ${widgetId}`);
    const entry: WidgetAppEntry = {
        id: await newWidgetAppId(content.url as string),
        content,
        sender: ev.getSender() ?? undefined,
        linked: { roomId: room.roomId, widgetId, roomName: room.name },
        stateTypes: WIDGET_STATE_TYPES.filter(
            (type) => !!room.currentState.getStateEvents(type, widgetId)?.getContent()?.url,
        ),
        // One that says which room it's in starts in the room it came from.
        defaultRoomId: usesRoomId(content) ? room.roomId : undefined,
        ...(keepSeparate ? { keepSeparate: true as const } : {}),
    };
    await changeWidgets(client, (widgets) => [...widgets.filter((w) => !hasId(w, entry.id)), stored(entry)]);
    await setAppPinned(client, entry.id, true);
}

/** Updates what's stored for a widget. */
export function updateWidgetApp(
    client: MatrixClient,
    appId: string,
    change: Partial<Omit<WidgetAppEntry, "id" | "bundled">>,
): Promise<void> {
    return changeWidgets(client, (widgets) => {
        const at = widgets.findIndex((w) => hasId(w, appId));
        const entry = at >= 0 ? entryFrom(widgets[at]) : undefined;
        if (!entry) return widgets;
        const next = [...widgets];
        // Keeps any fields a newer version of Haven added.
        next[at] = { ...(widgets[at] as object), ...stored({ ...entry, ...change }) };
        return next;
    });
}

/** The widget app whose page is open, if any (set by WidgetAppView). */
let openWidgetAppId: string | null = null;

export function noteWidgetAppOpen(appId: string | null): void {
    openWidgetAppId = appId;
}

/** Removes the widget from the user's apps, and its space bar pin. */
export async function removeWidgetApp(client: MatrixClient, appId: string): Promise<void> {
    // Leave its page first: once it's gone from the list, nothing renders that page.
    if (appId === openWidgetAppId) defaultDispatcher.dispatch({ action: Action.ViewHomePage }, true);
    await changeWidgets(client, (widgets) =>
        widgets.some((w) => hasId(w, appId)) ? widgets.filter((w) => !hasId(w, appId)) : widgets,
    );
    await setAppPinned(client, appId, false);
    await clearAppSettings(client, [appId]);
}

/** The state types adding the widget to a room writes: the ones its copy had, always including Element's. */
function typesToAdd(entry: WidgetAppEntry): string[] {
    return [...new Set([LEGACY_WIDGET_TYPE, ...(entry.stateTypes ?? WIDGET_STATE_TYPES)])];
}

/** Whether the user may add the widget to the room: they need to be able to send each type. */
export function canAddWidgetToRoom(client: MatrixClient, room: Room, entry: WidgetAppEntry): boolean {
    const me = client.getUserId();
    if (!me) return false;
    return typesToAdd(entry).every((type) => room.currentState.maySendStateEvent(type, me));
}

/** Puts a copy of the widget in a room: under the id its copy there had, if it was that room's. */
export async function addWidgetToRoom(client: MatrixClient, room: Room, entry: WidgetAppEntry): Promise<void> {
    const widgetId =
        entry.linked?.roomId === room.roomId
            ? entry.linked.widgetId
            : `haven_${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
    for (const type of typesToAdd(entry)) {
        // The SDK's sendStateEvent is typed against its own map of known state events.
        await (
            client as unknown as {
                sendStateEvent(roomId: string, type: string, content: object, stateKey: string): Promise<unknown>;
            }
        ).sendStateEvent(room.roomId, type, contentForRoom(entry, widgetId), widgetId);
    }
}

/** The widget as a room's copy of it: with its id in the URL, for clients that don't put it there. */
export function contentForRoom(entry: WidgetAppEntry, widgetId: string): Record<string, unknown> {
    const url = entry.content.url as string;
    const hashAt = url.indexOf("#");
    const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
    const hash = hashAt >= 0 ? url.slice(hashAt) : "";
    return {
        ...entry.content,
        url: `${base}${base.includes("?") ? "&" : "?"}widgetId=${encodeURIComponent(widgetId)}${hash}`,
    };
}

const TYPES = [WIDGET_APPS_EVENT_TYPE, OLD_WIDGET_APPS_EVENT_TYPE];

/** Live list of the widgets the user added, kept in sync with account data across devices. */
export function useWidgetAppEntries(client: MatrixClient): WidgetAppEntry[] {
    return useAccountData(client, TYPES, getWidgetAppEntries);
}

/** Past this many characters, menus say "Go to room" rather than stretching to fit the room's name. */
const MAX_ROOM_NAME_IN_MENU = 32;

/** The label of a menu item that opens an app's room. */
export function goToRoomLabel(roomName: string): string {
    return [...roomName].length > MAX_ROOM_NAME_IN_MENU ? "Go to room" : `Go to ${roomName}`;
}
