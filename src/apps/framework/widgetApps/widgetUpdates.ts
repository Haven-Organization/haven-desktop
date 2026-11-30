/*
 * Haven apps framework - changes to the copy of a widget that an app was added from
 *
 * A bridge changes its widget now and then (its icon, its URL). When the same account makes the
 * change, and the widget is still loaded from the same site, the app follows it. Any other change
 * could be someone in the room putting something else in its place, so the user is asked, on the
 * app's page. A copy that's removed, or whose room the user left, changes nothing.
 */

import { KnownMembership, type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { getAppSettings, setAppSettings } from "../appSettings";
import { contentOfStateEvent, getWidgetStateEvent, updateWidgetApp, type WidgetAppEntry } from "./widgetApps";
import { originOf } from "./widgetTemplate";

export interface WidgetUpdate {
    event: MatrixEvent;
    content: Record<string, unknown>;
    sender: string;
    roomName: string;
}

/** Whether a change is one the user's adding the widget covers. */
export function isTrustedUpdate(
    entry: WidgetAppEntry,
    update: { content: Record<string, unknown>; sender: string },
    me: string,
): boolean {
    const origin = originOf(entry.content.url);
    if (!origin || originOf(update.content.url) !== origin) return false;
    return update.sender === entry.sender || update.sender === me;
}

/** What the copy a widget app was added from is now, when that's not what the app has. */
export function findWidgetUpdate(client: MatrixClient, entry: WidgetAppEntry): WidgetUpdate | undefined {
    if (!entry.linked) return undefined;
    const room = client.getRoom(entry.linked.roomId);
    if (room?.getMyMembership() !== KnownMembership.Join) return undefined;
    const event = getWidgetStateEvent(room, entry.linked.widgetId);
    const content = event ? contentOfStateEvent(event) : undefined;
    if (!event || !content?.url || JSON.stringify(content) === JSON.stringify(entry.content)) return undefined;
    return { event, content, sender: event.getSender() ?? "", roomName: room.name };
}

export function acceptWidgetUpdate(client: MatrixClient, entry: WidgetAppEntry, update: WidgetUpdate): Promise<void> {
    return updateWidgetApp(client, entry.id, { content: update.content, sender: update.sender });
}

export function ignoreWidgetUpdate(client: MatrixClient, entry: WidgetAppEntry, update: WidgetUpdate): Promise<void> {
    return setAppSettings(client, entry.id, { ignoredUpdate: update.event.getId() });
}

/** Takes a change that's covered by the user's adding the widget. */
export async function followWidgetUpdate(client: MatrixClient, entry: WidgetAppEntry): Promise<void> {
    const update = findWidgetUpdate(client, entry);
    if (update && isTrustedUpdate(entry, update, client.getSafeUserId()))
        await acceptWidgetUpdate(client, entry, update);
}

/** A change to ask the user about: not one they're covered for, nor one they've ignored. */
export function widgetUpdateToAsk(client: MatrixClient, entry: WidgetAppEntry): WidgetUpdate | undefined {
    const update = findWidgetUpdate(client, entry);
    if (!update || isTrustedUpdate(entry, update, client.getSafeUserId())) return undefined;
    return getAppSettings(client, entry.id).ignoredUpdate === update.event.getId() ? undefined : update;
}
