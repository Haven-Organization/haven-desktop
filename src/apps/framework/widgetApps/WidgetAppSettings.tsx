/*
 * Haven apps framework - a widget app's page in Settings > Apps: its room, what it was allowed, and
 * removing it.
 */

import React, { type JSX } from "react";

import { SettingsSubsection } from "../../../../element-web/apps/web/src/components/views/settings/shared/SettingsSubsection";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { RemoveAppSubsection } from "../components/RemoveAppSubsection";
import { findWidgetApp, useWidgetAppEntries } from "./widgetApps";
import { widgetAppName } from "./widgetAppName";
import { WidgetRoomMenu } from "./WidgetRoomMenu";
import { originOf } from "./widgetTemplate";
import { WorldRelaySettings } from "../worldRelay/WorldRelaySettings";
import { AppPermissionsSubsection } from "./AppPermissionsSubsection";

export function WidgetAppSettings({ appId }: { appId: string }): JSX.Element | null {
    const client = useMatrixClientContext();
    useWidgetAppEntries(client);
    const entry = findWidgetApp(client, appId);
    if (!entry) return null;
    const site = originOf(entry.content.url);
    return (
        <>
            <SettingsSubsection
                heading="Room"
                description={
                    "The room the widget runs in. Some widgets show or do different things in different rooms; " +
                    "others don't need one." +
                    (site ? ` It's loaded from ${site}.` : "")
                }
            >
                <WidgetRoomMenu client={client} entry={entry} />
            </SettingsSubsection>
            <AppPermissionsSubsection client={client} entry={entry} name={widgetAppName(entry)} />
            {entry.worldRelay && <WorldRelaySettings appId={appId} name={widgetAppName(entry)} />}
            {!entry.bundled && <RemoveAppSubsection client={client} appId={appId} name={widgetAppName(entry)} />}
        </>
    );
}
