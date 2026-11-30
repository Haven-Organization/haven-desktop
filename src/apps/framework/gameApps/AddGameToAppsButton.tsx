/*
 * Haven apps framework - the "Add to Apps" button on a game's card, which adds the game to the
 * user's apps (gameApps.ts), or removes it again.
 *
 * A game whose file is encrypted can be added two ways: as it is, which needs its message for the
 * key, or as a decrypted copy the user uploads. They're asked which, with what each means.
 */

import React, { type JSX, useState } from "react";
import { type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";
import { Button, Tooltip } from "@vector-im/compound-web";
import { GridIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import Modal from "../../../../element-web/apps/web/src/Modal";
import ErrorDialog from "../../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import { askChoice } from "../components/ChoiceDialog";
import { gameAppsEnabled } from "../registry";
import { confirmRemoveFromApps } from "../removeFromApps";
import { addGameApp, findGameAppFor, newGameAppId, useGameAppEntries, type GameSource } from "./gameApps";
import { loadGameFile } from "./gameSource";

/** What's needed of a game to add it. */
export interface GameDescription {
    name: string;
    /** A small copy of its icon. */
    icon?: string;
    saveKey: string;
    /** Whether it keeps moves, as far as its files say. */
    usesMoves: boolean;
    loadFile: () => Promise<Blob>;
}

interface Props {
    mxEvent: MatrixEvent;
    /** The game's save key, when it has been read. */
    saveKey?: string;
    flash: boolean;
    /** Reads the game. Undefined when it can't be (its card says why). */
    describe: () => Promise<GameDescription | undefined>;
}

/** Asks how to add a game with an encrypted file. Undefined when the user canceled. */
async function askForEncrypted(
    client: MatrixClient,
    event: MatrixEvent,
    game: GameDescription,
): Promise<GameSource | undefined> {
    const choice = await askChoice("This game's file is encrypted", <p>How do you want to add {game.name}?</p>, [
        {
            id: "message",
            label: "Use the encrypted file",
            caption:
                "It's kept decrypted on this device only. Your other devices need the room and the message to still be there.",
            kind: "primary",
        },
        {
            id: "upload",
            label: "Upload a decrypted copy",
            caption: "It works on all your devices without the room, but your server can read the file.",
        },
    ]);
    if (choice === "message") return { kind: "event", roomId: event.getRoomId()!, eventId: event.getId()! };
    if (choice === "upload") {
        const content = event.getContent();
        const { content_uri: url } = await client.uploadContent(await game.loadFile(), {
            name: content.filename ?? content.body,
            type: content.info?.mimetype ?? "application/octet-stream",
        });
        return { kind: "mxc", url };
    }
    return undefined;
}

export function AddGameToAppsButton({ mxEvent, saveKey, flash, describe }: Props): JSX.Element | null {
    const client = useMatrixClientContext();
    const entries = useGameAppEntries(client);
    const [busy, setBusy] = useState(false);
    const roomId = mxEvent.getRoomId();
    const eventId = mxEvent.getId();
    // Not for a message that hasn't been sent yet: it has no id to link to.
    if (!gameAppsEnabled() || !roomId || !eventId?.startsWith("$")) return null;

    const content = mxEvent.getContent();
    const added = findGameAppFor(entries, { roomId, eventId, mxc: content.url, saveKey });
    const label = added ? "Remove from Apps" : "Add to Apps";

    const add = async (): Promise<void> => {
        const game = await describe();
        if (!game) return; // The card says why it can't be read.
        const source: GameSource | undefined = content.file
            ? await askForEncrypted(client, mxEvent, game)
            : { kind: "mxc", url: content.url };
        if (!source) return;
        const entry = {
            id: newGameAppId(game.saveKey),
            name: game.name,
            source,
            saveKey: game.saveKey,
            usesMoves: game.usesMoves,
            icon: game.icon,
            flash: flash || undefined,
            fileName: content.filename ?? content.body,
            mimetype: content.info?.mimetype,
            size: content.info?.size,
            origin: { roomId, eventId, roomName: client.getRoom(roomId)?.name },
            defaultMoves: { kind: "account" } as const,
        };
        await addGameApp(client, entry);
        // Into the device cache now, while the file can be had.
        if (source.kind === "event") {
            await loadGameFile(client, entry).catch((e) => logger.warn("Couldn't cache a game", e));
        }
    };

    const onClick = async (): Promise<void> => {
        setBusy(true);
        try {
            if (added) await confirmRemoveFromApps(client, added.id, added.name);
            else await add();
        } catch (e) {
            logger.error("Couldn't change a game app", e);
            Modal.createDialog(ErrorDialog, {
                title: "Couldn't add the game to Apps",
                description: "Check your connection and try again.",
            });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Tooltip label={label} caption={added ? undefined : "Keep this game in your apps, next to your spaces"}>
            <Button
                kind={added ? "primary" : "secondary"}
                size="md"
                Icon={GridIcon}
                iconOnly
                aria-label={label}
                aria-pressed={!!added}
                disabled={busy}
                onClick={onClick}
            />
        </Tooltip>
    );
}
