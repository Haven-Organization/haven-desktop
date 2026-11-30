/*
 * Haven apps framework - listStoredGames, kept up to date.
 */

import { useEffect, useState } from "react";
import { ClientEvent, type MatrixClient, type MatrixEvent, RoomEvent } from "matrix-js-sdk/src/matrix";

import { WEBXDC_MOVES_TYPE_PREFIX, WEBXDC_SAVE_TYPE_PREFIX } from "../../../../element-web/apps/web/src/utils/webxdc";
import { listStoredGames, type StoredGame } from "./gameStorage";

export function useStoredGames(client: MatrixClient): StoredGame[] {
    const [games, setGames] = useState(() => listStoredGames(client));
    useEffect(() => {
        const update = (): void => setGames(listStoredGames(client));
        update();
        const onAccountData = (ev: MatrixEvent): void => {
            const type = ev.getType();
            if (type.startsWith(WEBXDC_SAVE_TYPE_PREFIX) || type.startsWith(WEBXDC_MOVES_TYPE_PREFIX)) update();
        };
        client.on(ClientEvent.AccountData, onAccountData);
        client.on(RoomEvent.AccountData, onAccountData);
        return () => {
            client.removeListener(ClientEvent.AccountData, onAccountData);
            client.removeListener(RoomEvent.AccountData, onAccountData);
        };
    }, [client]);
    return games;
}
