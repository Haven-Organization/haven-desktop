/*
 * Haven: MSC2545 (Image Packs) — room settings "Emoji & Stickers" tab.
 *
 * List view: create a new pack, list existing packs (avatar/name/image count), View to open one,
 * X to delete one (deletion = writing an empty pack, since Matrix state can't truly be deleted -
 * see ImagePacks.ts's own doc). "View" opens the shared PackEditor (see
 * settings/emojistickers/PackEditor.tsx) - also used, unchanged, by the user settings tab's own
 * "Emoji & Stickers" pack browser.
 */

import React, { type JSX, useCallback, useState } from "react";
import { type Room, RoomStateEvent } from "matrix-js-sdk/src/matrix";

import { _t } from "../../../../../languageHandler";
import SettingsTab from "../SettingsTab";
import { SettingsSection } from "../../shared/SettingsSection";
import { SettingsSubsection } from "../../shared/SettingsSubsection";
import AccessibleButton from "../../../elements/AccessibleButton";
import Field from "../../../elements/Field";
import Spinner from "../../../elements/Spinner";
import { useRoomState } from "../../../../../hooks/useRoomState";
import { useEventEmitterState } from "../../../../../hooks/useEventEmitter";
import {
    getRoomImagePacksForManagement,
    canManageImagePacks,
    getPackAvatarMxc,
    newPackStateKey,
    saveRoomImagePack,
    packDisplayName,
    getParentSpacePacks,
    type RoomImagePack,
} from "../../../../../utils/ImagePacks";
import defaultDispatcher from "../../../../../dispatcher/dispatcher";
import { Action } from "../../../../../dispatcher/actions";
import { type ViewRoomPayload } from "../../../../../dispatcher/payloads/ViewRoomPayload";
import { PackEditor, PackAvatar } from "../../emojistickers/PackEditor";
import { consumePendingManagePackStateKey } from "../../../../../utils/pendingManagePack";
import { PackRowMenu } from "../../emojistickers/PackRowMenu";
import { actingUserIdIn } from "../../../../../../../../../src/apps/framework/multiAccount/borrowedRooms";

interface Props {
    room: Room;
    closeSettingsFn?(): void;
}

/** Tells packs apart across rooms: a parent space's pack can share a state_key with one of this room's. */
function packKey(pack: RoomImagePack): string {
    return `${pack.roomId} ${pack.stateKey}`;
}

export default function EmojiStickersRoomSettingsTab({ room, closeSettingsFn }: Props): JSX.Element {
    const client = room.client;
    // Haven: the account managing the room, if it's another of the user's (multiAccount/)
    const myUserId = actingUserIdIn(room.roomId, client.getSafeUserId());

    const packs = useRoomState(
        room,
        useCallback(() => getRoomImagePacksForManagement(room), [room]),
    );
    // Haven: the packs of the spaces above this one, listed after its own and usable in its pickers
    // (see ImagePacks.ts's getParentSpacePacks). Read again on any room state change, since a pack or
    // a space link can change in any of those spaces.
    const parentPacks = useEventEmitterState(
        client,
        RoomStateEvent.Events,
        useCallback(() => getParentSpacePacks(room, true), [room]),
    );
    const canManage = useRoomState(
        room,
        useCallback(() => canManageImagePacks(room, myUserId), [room, myUserId]),
    );

    // Haven: consumes utils/pendingManagePack.ts's own hand-off - the emoji picker's manage gear
    // queues a specific pack's own state_key here just before dispatching open_room_settings, so
    // this tab opens straight into that pack's editor, the same as clicking "View" on it directly.
    // A lazy initializer (not a mount effect) so it's captured before render, not racing a
    // StrictMode double-invoke.
    const [openKey, setOpenKey] = useState<string | null>(() => {
        const stateKey = consumePendingManagePackStateKey();
        return stateKey === null ? null : `${room.roomId} ${stateKey}`;
    });
    const [newPackName, setNewPackName] = useState("");
    const [busy, setBusy] = useState(false);

    const handleCreate = useCallback(async (): Promise<void> => {
        const name = newPackName.trim();
        if (!name) return;
        setBusy(true);
        try {
            const stateKey = newPackStateKey(room, name);
            await saveRoomImagePack(client, room.roomId, stateKey, { pack: { display_name: name }, images: {} });
            setNewPackName("");
            setOpenKey(`${room.roomId} ${stateKey}`);
        } finally {
            setBusy(false);
        }
    }, [client, room, newPackName]);

    const openPack = packs?.find((p) => packKey(p) === openKey);
    if (openPack) {
        return (
            <PackEditor
                key={openKey}
                room={room}
                pack={openPack}
                canManage={!!canManage}
                onBack={() => setOpenKey(null)}
            />
        );
    }
    const openParentPack = parentPacks.find(({ pack }) => packKey(pack) === openKey);
    if (openParentPack) {
        return (
            <PackEditor
                key={openKey}
                room={openParentPack.space}
                pack={openParentPack.pack}
                canManage={canManageImagePacks(openParentPack.space, myUserId)}
                onBack={() => setOpenKey(null)}
            />
        );
    }

    const openSpaceHome = (space: Room): void => {
        closeSettingsFn?.();
        defaultDispatcher.dispatch<ViewRoomPayload>({
            action: Action.ViewRoom,
            room_id: space.roomId,
            metricsTrigger: undefined,
        });
    };

    return (
        <SettingsTab>
            <SettingsSection heading={_t("room_settings|emoji_stickers|title")}>
                {canManage && (
                    <SettingsSubsection heading={_t("room_settings|emoji_stickers|new_pack")}>
                        <div className="mx_EmojiStickersSettingsTab_newPack">
                            <Field
                                label={_t("room_settings|emoji_stickers|pack_name")}
                                value={newPackName}
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNewPackName(e.currentTarget.value)}
                                disabled={busy}
                                onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                                    if (e.key === "Enter") void handleCreate();
                                }}
                            />
                            <AccessibleButton kind="primary" onClick={handleCreate} disabled={busy || !newPackName.trim()}>
                                {_t("action|create")}
                            </AccessibleButton>
                        </div>
                    </SettingsSubsection>
                )}
                <SettingsSubsection heading={_t("room_settings|emoji_stickers|packs")}>
                    {(!packs || packs.length === 0) && parentPacks.length === 0 ? (
                        <div className="mx_EmojiStickersSettingsTab_empty">
                            {_t(
                                room.isSpaceRoom()
                                    ? "room_settings|emoji_stickers|no_packs_space"
                                    : "room_settings|emoji_stickers|no_packs",
                            )}
                        </div>
                    ) : (
                        <div className="mx_EmojiStickersSettingsTab_packList">
                            {(packs ?? []).map((pack) => (
                                <div className="mx_EmojiStickersSettingsTab_packRow" key={pack.stateKey}>
                                    <PackAvatar mxcUrl={getPackAvatarMxc(pack, client)} room={room} />
                                    <div className="mx_EmojiStickersSettingsTab_packInfo">
                                        <span
                                            className="mx_EmojiStickersSettingsTab_packName"
                                            title={packDisplayName(pack.content, pack.stateKey)}
                                        >
                                            {packDisplayName(pack.content, pack.stateKey)}
                                        </span>
                                        <span className="mx_EmojiStickersSettingsTab_packCount">
                                            {_t("room_settings|emoji_stickers|image_count", {
                                                count: Object.keys(pack.content.images).length,
                                            })}
                                        </span>
                                    </div>
                                    <AccessibleButton kind="primary_outline" onClick={() => setOpenKey(packKey(pack))}>
                                        {_t("action|view")}
                                    </AccessibleButton>
                                    <PackRowMenu
                                        matrixClient={client}
                                        pack={pack}
                                        canManage={!!canManage}
                                        closeSettingsFn={closeSettingsFn}
                                        onBusyChange={setBusy}
                                    />
                                </div>
                            ))}
                            {parentPacks.map(({ pack, space }) => (
                                <div className="mx_EmojiStickersSettingsTab_packRow" key={packKey(pack)}>
                                    <PackAvatar mxcUrl={getPackAvatarMxc(pack, client)} room={space} />
                                    <div className="mx_EmojiStickersSettingsTab_packInfo">
                                        <span
                                            className="mx_EmojiStickersSettingsTab_packName"
                                            title={packDisplayName(pack.content, pack.stateKey)}
                                        >
                                            {packDisplayName(pack.content, pack.stateKey)}
                                        </span>
                                        {/* The space the pack comes from, like Favorite Packs shows a pack's
                                            room. Opens that space's home. */}
                                        <AccessibleButton
                                            kind="link_inline"
                                            className="mx_EmojiStickersSettingsTab_packSpace"
                                            title={space.name}
                                            onClick={() => openSpaceHome(space)}
                                        >
                                            {space.name}
                                        </AccessibleButton>
                                    </div>
                                    <AccessibleButton kind="primary_outline" onClick={() => setOpenKey(packKey(pack))}>
                                        {_t("action|view")}
                                    </AccessibleButton>
                                    <PackRowMenu
                                        matrixClient={client}
                                        pack={pack}
                                        canManage={canManageImagePacks(space, myUserId)}
                                        closeSettingsFn={closeSettingsFn}
                                        onBusyChange={setBusy}
                                    />
                                </div>
                            ))}
                        </div>
                    )}
                    {busy && <Spinner />}
                </SettingsSubsection>
            </SettingsSection>
        </SettingsTab>
    );
}
