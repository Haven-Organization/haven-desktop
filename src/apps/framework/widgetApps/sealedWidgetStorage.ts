/*
 * Haven apps framework - what the sealed bridge widgets keep (see sealedWidget.ts). A sealed frame
 * has no storage of its own, so Haven keeps it: "local" (strings, the user's own network sign-ins
 * among them) and "keys" (key pairs no script can read out) in a database for each Matrix account,
 * deleted when the account signs out, and "session" (strings) in memory.
 *
 * Nothing here is logged: it's as private as Haven's own session.
 */

import { logger } from "matrix-js-sdk/src/logger";

export type StorageArea = "local" | "session" | "keys";

export interface StoredData {
    local: Record<string, string>;
    session: Record<string, string>;
    keys: Record<string, unknown>;
}

export const MAX_VALUE_LENGTH = 256 * 1024;
export const MAX_WIDGET_LENGTH = 2 * 1024 * 1024;
export const MAX_AREA_ENTRIES = 200;
const MAX_NAME_LENGTH = 1024;
const MAX_KEY_DEPTH = 3;
/** What a key counts as towards the limits, whatever its real size. */
const KEY_LENGTH = 1024;

const ENTRIES = "entries";
const databaseName = (userId: string): string => `haven-bridge-widgets:${userId}`;

const sessions = new Map<string, Map<string, string>>();
/** Counts an account's sign-outs, so a widget still running from before one can't write after it. */
const signOuts = new Map<string, number>();
const signOutsOf = (userId: string): number => signOuts.get(userId) ?? 0;

/** How much a value counts towards the limits, or undefined when the area can't hold it. */
function lengthOf(area: StorageArea, value: unknown, depth = 0): number | undefined {
    if (typeof value === "string") return value.length;
    if (area !== "keys") return undefined;
    if (typeof CryptoKey !== "undefined" && value instanceof CryptoKey) return KEY_LENGTH;
    if (depth > 0 && (typeof value === "number" || typeof value === "boolean")) return 8;
    if (!value || Object.prototype.toString.call(value) !== "[object Object]" || depth >= MAX_KEY_DEPTH) {
        return undefined;
    }
    let total = 0;
    for (const [name, inner] of Object.entries(value)) {
        const length = lengthOf(area, inner, depth + 1);
        if (length === undefined) return undefined;
        total += name.length + length;
    }
    return total;
}

const result = <T>(req: IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
        req.onsuccess = (): void => resolve(req.result);
        req.onerror = (): void => reject(req.error);
    });

function open(userId: string): Promise<IDBDatabase> {
    const req = indexedDB.open(databaseName(userId), 1);
    req.onupgradeneeded = (): void => void req.result.createObjectStore(ENTRIES);
    return result(req);
}

/** One widget's storage for one account. */
export class SealedWidgetStorage {
    private readonly session: Map<string, string>;
    private readonly signOutsBefore: number;
    /** Reads and writes, one after another. */
    private queue: Promise<unknown> = Promise.resolve();

    public constructor(
        private readonly userId: string,
        private readonly widget: string,
    ) {
        this.signOutsBefore = signOutsOf(userId);
        const id = JSON.stringify([userId, widget]);
        this.session = sessions.get(id) ?? new Map();
        sessions.set(id, this.session);
    }

    /** Everything the widget has kept. Only "session" when the browser's storage can't be read. */
    public async load(): Promise<StoredData> {
        const data: StoredData = {
            local: Object.create(null),
            session: Object.fromEntries(this.session),
            keys: Object.create(null),
        };
        try {
            for (const [[, area, name], value] of await this.enqueue(() => this.entries())) {
                if (area === "local") data.local[name] = value as string;
                else data.keys[name] = value;
            }
        } catch (e) {
            logger.warn(`Couldn't read what the ${this.widget} widget kept`, (e as Error)?.name);
        }
        return data;
    }

    /** Keeps a value, or deletes it when null. Rejects when it can't. */
    public async store(area: unknown, name: unknown, value: unknown): Promise<void> {
        if (area !== "local" && area !== "session" && area !== "keys") throw new Error("Not a storage area");
        if (typeof name !== "string" || name.length > MAX_NAME_LENGTH) throw new Error("Not a name");
        const length = value === null ? 0 : lengthOf(area, value);
        if (length === undefined) throw new Error("Not a value this area can hold");
        if (length > MAX_VALUE_LENGTH) throw new Error("Too large");
        this.checkSignedIn();

        if (area === "session") {
            if (value === null) this.session.delete(name);
            else {
                this.checkRoom(
                    [...this.session].filter(([n]) => n !== name).map(([, v]) => v.length),
                    length,
                );
                this.session.set(name, value as string);
            }
            return;
        }
        await this.enqueue(() => this.write(area, name, value, length));
    }

    private async write(area: "local" | "keys", name: string, value: unknown, length: number): Promise<void> {
        const others = value === null ? [] : (await this.entries()).filter(([[, a, n]]) => !(a === area && n === name));
        if (value !== null) {
            const inArea = others.filter(([[, a]]) => a === area).length;
            this.checkRoom(
                others.map(([[, a], v]) => lengthOf(a, v) ?? 0),
                length,
                inArea,
            );
        }
        await this.withStore("readwrite", async (store) => {
            const id = [this.widget, area, name];
            if (value === null) await result(store.delete(id));
            else await result(store.put(value, id));
        });
    }

    private checkRoom(others: number[], length: number, count = others.length): void {
        if (count >= MAX_AREA_ENTRIES) throw new Error("Too many values");
        if (others.reduce((sum, l) => sum + l, length) > MAX_WIDGET_LENGTH) throw new Error("Too much stored");
    }

    private checkSignedIn(): void {
        if (signOutsOf(this.userId) !== this.signOutsBefore) throw new Error("Signed out");
    }

    private entries(): Promise<Array<[[string, "local" | "keys", string], unknown]>> {
        return this.withStore("readonly", async (store) => {
            const range = IDBKeyRange.bound([this.widget], [this.widget, []]);
            const [ids, values] = await Promise.all([result(store.getAllKeys(range)), result(store.getAll(range))]);
            return ids.map((id, i) => [id as [string, "local" | "keys", string], values[i]]);
        });
    }

    private async withStore<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => Promise<T>): Promise<T> {
        this.checkSignedIn();
        const db = await open(this.userId);
        try {
            this.checkSignedIn();
            const tx = db.transaction(ENTRIES, mode);
            const done = new Promise<void>((resolve, reject) => {
                tx.oncomplete = (): void => resolve();
                tx.onabort = tx.onerror = (): void => reject(tx.error);
            });
            const [value] = await Promise.all([use(tx.objectStore(ENTRIES)), done]);
            return value;
        } finally {
            db.close();
        }
    }

    private enqueue<T>(work: () => Promise<T>): Promise<T> {
        const next = this.queue.then(work);
        this.queue = next.catch(() => {});
        return next;
    }
}

/** Deletes everything the widgets kept for an account, and ends what's still running for it. */
export async function clearSealedWidgetStorage(userId: string | null): Promise<void> {
    if (!userId) return;
    signOuts.set(userId, signOutsOf(userId) + 1);
    for (const id of [...sessions.keys()]) {
        if (JSON.parse(id)[0] !== userId) continue;
        sessions.get(id)!.clear();
        sessions.delete(id);
    }
    if (typeof indexedDB === "undefined") return;
    await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(databaseName(userId));
        // Blocked: it goes as soon as the write that's finishing has.
        req.onsuccess = req.onblocked = (): void => resolve();
        req.onerror = (): void => {
            logger.error("Couldn't delete what the bridge widgets kept", req.error?.name);
            resolve();
        };
    });
}
