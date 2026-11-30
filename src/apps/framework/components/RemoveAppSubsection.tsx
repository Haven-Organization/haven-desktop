/*
 * Haven apps framework - "Remove from Apps" on an added app's page in Settings > Apps.
 */

import React, { type JSX } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { SettingsSubsection } from "../../../../element-web/apps/web/src/components/views/settings/shared/SettingsSubsection";
import { confirmRemoveFromApps } from "../removeFromApps";

interface Props {
    client: MatrixClient;
    appId: string;
    name: string;
}

export function RemoveAppSubsection({ client, appId, name }: Props): JSX.Element {
    return (
        <SettingsSubsection heading="Remove">
            <div>
                <AccessibleButton kind="danger_outline" onClick={() => void confirmRemoveFromApps(client, appId, name)}>
                    Remove from Apps
                </AccessibleButton>
            </div>
        </SettingsSubsection>
    );
}
