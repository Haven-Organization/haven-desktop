/*
 * Haven apps framework - "Permissions" on a widget app's page in Settings > Apps: the answers the
 * user told it to remember on this device, each of which can be forgotten so the app asks again.
 */

import React, { type JSX, useEffect, useReducer, useState } from "react";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { SettingsSubsection } from "../../../../element-web/apps/web/src/components/views/settings/shared/SettingsSubsection";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { CapabilityText } from "../../../../element-web/apps/web/src/widgets/CapabilityText";
import { type WidgetMediaPermission } from "../../../../element-web/apps/web/src/widgets/WidgetMediaPermissions";
import {
    forgetForApp,
    forgetMediaForApp,
    type RememberedChoice,
    type RememberedInPlace,
    type RememberedMedia,
    rememberedForApp,
    rememberedMediaForApp,
} from "./appPermissions";
import { type WidgetAppEntry } from "./widgetApps";

const MEDIA: Record<WidgetMediaPermission, string> = { camera: "Camera", microphone: "Microphone" };

function placeName(client: MatrixClient, roomId: string | null): string {
    if (!roomId) return "With no room";
    return `In ${client.getRoom(roomId)?.name ?? roomId}`;
}

function Choice({ text, onForget }: { text: React.ReactNode; onForget: () => void }): JSX.Element {
    return (
        <li className="haven_AppPermissions_choice">
            <div className="haven_AppPermissions_text">{text}</div>
            <AccessibleButton kind="link_inline" onClick={onForget}>
                Ask again
            </AccessibleButton>
        </li>
    );
}

function Place({
    client,
    place,
    forget,
}: {
    client: MatrixClient;
    place: RememberedInPlace;
    forget: (choice: RememberedChoice) => void;
}): JSX.Element {
    return (
        <div className="haven_AppPermissions_place">
            <div className="haven_AppPermissions_placeName">{placeName(client, place.roomId)}</div>
            <ul className="haven_AppPermissions_choices">
                {place.capabilities.length > 0 && (
                    <Choice
                        text={
                            <>
                                Allowed to:
                                <ul>
                                    {place.capabilities.map((capability) => (
                                        <li key={capability}>
                                            {CapabilityText.for(capability, place.kind, client).primary}
                                        </li>
                                    ))}
                                </ul>
                            </>
                        }
                        onForget={() => forget("capabilities")}
                    />
                )}
                {place.loadsWithoutAsking && (
                    <Choice text="Loads without asking first" onForget={() => forget("load")} />
                )}
                {place.identity && (
                    <Choice
                        text={
                            place.identity === "allowed"
                                ? "May confirm who you are to its site"
                                : "May not confirm who you are to its site"
                        }
                        onForget={() => forget("identity")}
                    />
                )}
            </ul>
        </div>
    );
}

export function AppPermissionsSubsection({
    client,
    entry,
    name,
}: {
    client: MatrixClient;
    entry: WidgetAppEntry;
    name: string;
}): JSX.Element {
    const [version, changed] = useReducer((n: number) => n + 1, 0);
    const [media, setMedia] = useState<RememberedMedia | undefined>();
    useEffect(() => {
        let live = true;
        void rememberedMediaForApp(entry).then((value) => live && setMedia(value));
        return () => {
            live = false;
        };
    }, [entry, version]);

    const places = rememberedForApp(client, entry);
    const mediaChoices = (Object.keys(MEDIA) as WidgetMediaPermission[]).filter((p) => media?.[p] !== undefined);
    const nothing = places.length === 0 && mediaChoices.length === 0;

    const forget = (roomId: string | null, choice: RememberedChoice): void => {
        forgetForApp(client, entry, roomId, choice);
        changed();
    };
    const forgetMedia = async (permission: WidgetMediaPermission): Promise<void> => {
        await forgetMediaForApp(entry, permission);
        changed();
    };
    const forgetAll = async (): Promise<void> => {
        for (const place of places) {
            if (place.capabilities.length) forgetForApp(client, entry, place.roomId, "capabilities");
            if (place.loadsWithoutAsking) forgetForApp(client, entry, place.roomId, "load");
            if (place.identity) forgetForApp(client, entry, place.roomId, "identity");
        }
        for (const permission of mediaChoices) await forgetMediaForApp(entry, permission);
        changed();
    };

    return (
        <SettingsSubsection
            heading="Permissions"
            description={
                nothing
                    ? `${name} has no answers remembered on this device. It asks when it needs something.`
                    : `What you told ${name} to remember on this device. Choose Ask again and it asks the next ` +
                      "time it needs it. If it's open now, reopen it for this to take effect."
            }
        >
            {!nothing && (
                <div className="haven_AppPermissions">
                    {places.map((place) => (
                        <Place
                            key={place.roomId ?? ""}
                            client={client}
                            place={place}
                            forget={(choice) => forget(place.roomId, choice)}
                        />
                    ))}
                    {mediaChoices.length > 0 && (
                        <div className="haven_AppPermissions_place">
                            <div className="haven_AppPermissions_placeName">Camera and microphone</div>
                            <ul className="haven_AppPermissions_choices">
                                {mediaChoices.map((permission) => (
                                    <Choice
                                        key={permission}
                                        text={`${MEDIA[permission]}: ${media![permission] ? "always allowed" : "never allowed"}`}
                                        onForget={() => void forgetMedia(permission)}
                                    />
                                ))}
                            </ul>
                        </div>
                    )}
                    <div>
                        <AccessibleButton kind="danger_outline" onClick={() => void forgetAll()}>
                            Ask again about everything
                        </AccessibleButton>
                    </div>
                </div>
            )}
        </SettingsSubsection>
    );
}
