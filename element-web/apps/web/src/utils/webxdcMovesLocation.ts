/*
 * Haven: where a webxdc game's moves are kept, and starting the log that keeps them there.
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { AccountWebxdcUpdates } from "./WebxdcAccountUpdates";
import { LocalWebxdcUpdates, type WebxdcMoves, WebxdcUpdates } from "./WebxdcUpdates";

export type WebxdcMovesLocation =
    /** With the game's message in a room, for everyone there: the only place with other players. */
    | { kind: "room"; roomId: string; eventId: string }
    /** In the player's account data. */
    | { kind: "account" }
    /** Nowhere: the game has them until it's closed. */
    | { kind: "none" };

export function startWebxdcMoves(
    client: MatrixClient,
    location: WebxdcMovesLocation,
    saveKey: string,
    name?: string,
): WebxdcMoves {
    switch (location.kind) {
        case "room":
            return new WebxdcUpdates(client, location.roomId, location.eventId);
        case "account":
            return new AccountWebxdcUpdates(client, saveKey, name);
        case "none":
            return new LocalWebxdcUpdates();
    }
}
