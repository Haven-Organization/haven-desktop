/*
 * Haven: MSC4459 (Image pack references) — "Find Pack" dialog.
 *
 * Opened from MessageContextMenu's own "Find Pack" option, which appears whenever an event carries
 * an image_source_packs reference (a sticker, a text message with an inline custom emoji), or from
 * ReactionsDialog for a custom emoji reaction. This is the "client uses references to let the
 * user find the pack" half of MSC4459's implementation requirements - the "client sends references"
 * half lives in utils/imageSourcePacks.ts's own buildImageSourcePacks/buildImageSourcePacksFromModel.
 *
 * A message's emoji can come from several packs, so this lists each, with the emoji that came from
 * it. Each pack has three states: the referenced room isn't joined yet (offer to preview it -
 * MSC4459 only ever references public/knockable rooms, so a preview should always be possible); the
 * room is joined but the pack itself is gone (state can't truly be deleted in Matrix, but an empty
 * pack counts as deleted - see ImagePacks.ts's own doc); or the pack is still there, in which case
 * this shows the same avatar/name/room summary as AddToPackDialog's own rows, plus buttons to view
 * it (the shared PackEditor, permission-aware) or toggle favouriting it.
 */

import React, { type JSX, useCallback, useEffect, useState } from "react";
import { type Room } from "matrix-js-sdk/src/matrix";

import BaseDialog from "./BaseDialog";
import { _t } from "../../../languageHandler";
import { MatrixClientPeg } from "../../../MatrixClientPeg";
import dis from "../../../dispatcher/dispatcher";
import { Action } from "../../../dispatcher/actions";
import { type ViewRoomPayload } from "../../../dispatcher/payloads/ViewRoomPayload";
import AccessibleButton from "../elements/AccessibleButton";
import Spinner from "../elements/Spinner";
import { type ImageSourcePackGroup, type ImageSourcePackRef } from "../../../utils/imageSourcePacks";
import {
    type RoomImagePack,
    getRoomImagePacks,
    getPackAvatarMxc,
    packDisplayName,
    canManageImagePacks,
    isPackFavorited,
    getFavoritePackRefs,
    setFavoritePackRefs,
} from "../../../utils/ImagePacks";
import { packImageUrl, usePackImageUrlUpdates } from "../../../emojipicker/packImageUrl";
import { PackEditor, PackAvatar } from "../settings/emojistickers/PackEditor";

interface Props {
    /** The packs to show, from getImageSourcePackGroups. */
    packs: ImageSourcePackGroup[];
    onFinished: () => void;
}

/** The emoji that came from a pack, and how many. */
function PackImages({ images }: Pick<ImageSourcePackGroup, "images">): JSX.Element {
    const client = MatrixClientPeg.safeGet();
    usePackImageUrlUpdates();
    return (
        <div className="mx_FindPackDialog_images">
            {images.map(({ mxcUrl, shortcode }) => {
                const label = shortcode && `:${shortcode}:`;
                return (
                    <img key={mxcUrl} src={packImageUrl(mxcUrl, client, 48)} alt={label} title={label || undefined} />
                );
            })}
            <span>{_t("timeline|context_menu|find_pack_emoji_count", { count: images.length })}</span>
        </div>
    );
}

/** The name of a room the user isn't in, once the server says, if it does. */
function useUnjoinedRoomName(packRef: ImageSourcePackRef, joined: boolean): string | undefined {
    const [name, setName] = useState<string>();
    useEffect(() => {
        if (joined) return;
        let cancelled = false;
        MatrixClientPeg.safeGet()
            .getRoomSummary(packRef.room_id, packRef.via)
            .then(
                (summary) => {
                    if (!cancelled) setName(summary.name || summary.canonical_alias);
                },
                () => {}, // the pack can still be previewed without it
            );
        return () => {
            cancelled = true;
        };
    }, [packRef, joined]);
    return name;
}

interface PackRowProps {
    packRef: ImageSourcePackRef;
    room: Room | null;
    pack?: RoomImagePack;
    /** Whether any pack's favorite is being saved. They're all saved as one list, so only one at a time. */
    busy: boolean;
    setBusy: (busy: boolean) => void;
    onView: () => void;
    onFinished: () => void;
}

function PackRow({ packRef, room, pack, busy, setBusy, onView, onFinished }: PackRowProps): JSX.Element {
    const client = MatrixClientPeg.safeGet();
    const [favorited, setFavorited] = useState(() => isPackFavorited(client, packRef.room_id, packRef.state_key));
    const [saving, setSaving] = useState(false);
    const unjoinedRoomName = useUnjoinedRoomName(packRef, !!room);

    const handlePreviewRoom = useCallback((): void => {
        dis.dispatch<ViewRoomPayload>({
            action: Action.ViewRoom,
            room_id: packRef.room_id,
            via_servers: packRef.via ?? [],
            should_peek: true,
            metricsTrigger: undefined,
        });
        onFinished();
    }, [packRef, onFinished]);

    const handleToggleFavourite = async (): Promise<void> => {
        setBusy(true);
        setSaving(true);
        try {
            const refs = getFavoritePackRefs(client);
            const isThisPack = (r: { roomId: string; stateKey: string }): boolean =>
                r.roomId === packRef.room_id && r.stateKey === packRef.state_key;
            const nextRefs = favorited
                ? refs.filter((r) => !isThisPack(r))
                : [...refs, { roomId: packRef.room_id, stateKey: packRef.state_key }];
            await setFavoritePackRefs(client, nextRefs);
            setFavorited(!favorited);
        } finally {
            setBusy(false);
            setSaving(false);
        }
    };

    if (!room) {
        return (
            <div className="mx_FindPackDialog_row">
                <div className="mx_FindPackDialog_rowInfo">
                    {unjoinedRoomName && <span className="mx_FindPackDialog_rowName">{unjoinedRoomName}</span>}
                    <span className="mx_FindPackDialog_message">
                        {_t("timeline|context_menu|find_pack_not_joined")}
                    </span>
                </div>
                <AccessibleButton kind="primary" onClick={handlePreviewRoom}>
                    {_t("timeline|context_menu|find_pack_preview_room")}
                </AccessibleButton>
            </div>
        );
    }

    if (!pack) {
        return <div className="mx_FindPackDialog_message">{_t("timeline|context_menu|find_pack_gone")}</div>;
    }

    return (
        <div className="mx_FindPackDialog_row">
            <PackAvatar mxcUrl={getPackAvatarMxc(pack, client)} room={room} size="40px" />
            <div className="mx_FindPackDialog_rowInfo">
                <span className="mx_FindPackDialog_rowName">{packDisplayName(pack.content, pack.stateKey)}</span>
                <span className="mx_FindPackDialog_rowRoom">{room.name}</span>
            </div>
            <AccessibleButton kind="primary_outline" onClick={onView} disabled={busy}>
                {_t("action|view")}
            </AccessibleButton>
            <AccessibleButton kind="primary_outline" onClick={handleToggleFavourite} disabled={busy}>
                {saving ? (
                    <Spinner />
                ) : favorited ? (
                    _t("timeline|context_menu|find_pack_unfavourite")
                ) : (
                    _t("timeline|context_menu|find_pack_favourite")
                )}
            </AccessibleButton>
        </div>
    );
}

export default function FindPackDialog({ packs, onFinished }: Props): JSX.Element {
    const client = MatrixClientPeg.safeGet();
    const [viewing, setViewing] = useState<ImageSourcePackRef | null>(null);
    const [busy, setBusy] = useState(false);

    const findPack = (ref: ImageSourcePackRef): { room: Room | null; pack?: RoomImagePack } => {
        const room = client.getRoom(ref.room_id);
        return { room, pack: room ? getRoomImagePacks(room).find((p) => p.stateKey === ref.state_key) : undefined };
    };

    const viewed = viewing && findPack(viewing);
    const isViewingPack = !!(viewed?.room && viewed.pack);
    // One sticker or emoji needs no saying which: it's the one the user asked about.
    const showImages = packs.length > 1 || packs.some(({ images }) => images.length > 1);

    return (
        <BaseDialog
            title={_t("timeline|context_menu|find_pack")}
            className={isViewingPack ? undefined : "mx_FindPackDialog"}
            onFinished={onFinished}
            fixedWidth={false}
        >
            {viewed?.room && viewed.pack ? (
                <PackEditor
                    room={viewed.room}
                    pack={viewed.pack}
                    canManage={canManageImagePacks(viewed.room, client.getSafeUserId())}
                    onBack={() => setViewing(null)}
                />
            ) : (
                <ul className="mx_FindPackDialog_list">
                    {packs.map(({ ref, images }) => (
                        <li key={JSON.stringify([ref.room_id, ref.state_key])}>
                            {showImages && <PackImages images={images} />}
                            <PackRow
                                packRef={ref}
                                {...findPack(ref)}
                                busy={busy}
                                setBusy={setBusy}
                                onView={() => setViewing(ref)}
                                onFinished={onFinished}
                            />
                        </li>
                    ))}
                </ul>
            )}
        </BaseDialog>
    );
}
