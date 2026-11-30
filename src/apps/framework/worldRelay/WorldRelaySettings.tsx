/*
 * Haven - an app's world relay in Settings > Apps: whether it may act as the user, what it asks
 * about, and what it has done since it was opened.
 */

import React, { type JSX, useEffect, useReducer } from "react";

import { SettingsSubsection } from "../../../../element-web/apps/web/src/components/views/settings/shared/SettingsSubsection";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { findWidgetApp } from "../widgetApps/widgetApps";
import { getConsent, onConsentChange, setConsent, setSkipPublicJoins, skipsPublicJoins } from "./consent";
import { relayLog } from "./host";
import { relayOrigin } from "./policy";

export function WorldRelaySettings({ appId, name }: { appId: string; name: string }): JSX.Element | null {
    const client = useMatrixClientContext();
    const [, changed] = useReducer((n: number) => n + 1, 0);
    useEffect(() => onConsentChange(changed), []);
    const userId = client.getSafeUserId();
    const origin = relayOrigin(findWidgetApp(client, appId)?.content.url);
    if (!origin) return null;
    const consent = getConsent(userId, appId, origin);
    const set = (next: Parameters<typeof setConsent>[3]): void => setConsent(userId, appId, origin, next);
    const log = [...relayLog(userId, appId)].reverse();
    return (
        <SettingsSubsection
            heading="Acting as you"
            description={
                consent === "allowed"
                    ? `${name} may act as you in 3D worlds without signing in, on this device.`
                    : consent === "denied"
                      ? `${name} may not act as you on this device.`
                      : `${name} asks the next time it's opened.`
            }
        >
            {consent !== "denied" && (
                <AccessibleButton kind="danger_outline" onClick={() => set("denied")}>
                    Turn off
                </AccessibleButton>
            )}
            {consent !== undefined && (
                <AccessibleButton kind="primary_outline" onClick={() => set(undefined)}>
                    Ask again
                </AccessibleButton>
            )}
            {skipsPublicJoins(userId, appId) && (
                <AccessibleButton kind="link" onClick={() => setSkipPublicJoins(userId, appId, false)}>
                    Ask about joining public worlds again
                </AccessibleButton>
            )}
            {log.length > 0 && (
                <details>
                    <summary>What it did since it was opened</summary>
                    <ul>
                        {log.map(({ at, action, detail, ok }, i) => (
                            <li key={i}>
                                {new Date(at).toLocaleTimeString()} {action} {detail} {ok ? "" : "(refused or failed)"}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </SettingsSubsection>
    );
}
