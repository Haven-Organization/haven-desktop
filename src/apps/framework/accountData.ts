/*
 * Haven apps framework - reading and changing Haven's own account data. These types aren't part of
 * the SDK's closed map of known ones, so they go through a narrowly-typed escape hatch.
 */

import { useEffect, useState } from "react";
import { ClientEvent, type MatrixClient, type MatrixEvent } from "matrix-js-sdk/src/matrix";

type Content = Record<string, unknown>;

type UntypedClient = {
    getAccountData(type: string): MatrixEvent | undefined;
    setAccountData(type: string, content: Content): Promise<unknown>;
};
const untyped = (client: MatrixClient): UntypedClient => client as unknown as UntypedClient;

/** The content of one of Haven's account data types, or undefined when there's none. */
export function readAccountData(client: MatrixClient, type: string): Content | undefined {
    return untyped(client).getAccountData(type)?.getContent();
}

/** The last change of each type still on its way, by client. */
const changes = new WeakMap<MatrixClient, Map<string, Promise<unknown>>>();

/**
 * Changes one of Haven's account data types, one change at a time: each starts from the content the
 * one before it left. `change` returns the new content, or undefined to leave it as it is. Resolves
 * once the change has come back from the server, so a read right after sees it.
 */
export function changeAccountData(
    client: MatrixClient,
    type: string,
    change: (content: Content | undefined) => Content | undefined,
): Promise<void> {
    let byType = changes.get(client);
    if (!byType) changes.set(client, (byType = new Map()));
    const before = byType.get(type) ?? Promise.resolve();
    const next = before
        .catch(() => {})
        .then(async () => {
            const content = change(readAccountData(client, type));
            if (content) await untyped(client).setAccountData(type, content);
        });
    byType.set(type, next);
    return next;
}

/** What `read` makes of the client's account data, kept up to date as any of `types` changes. */
export function useAccountData<T>(
    client: MatrixClient,
    types: readonly string[],
    read: (client: MatrixClient) => T,
): T {
    const [value, setValue] = useState<T>(() => read(client));
    useEffect(() => {
        setValue(() => read(client));
        const onAccountData = (ev: MatrixEvent): void => {
            if (types.includes(ev.getType())) setValue(() => read(client));
        };
        client.on(ClientEvent.AccountData, onAccountData);
        return () => {
            client.removeListener(ClientEvent.AccountData, onAccountData);
        };
    }, [client, types, read]);
    return value;
}
