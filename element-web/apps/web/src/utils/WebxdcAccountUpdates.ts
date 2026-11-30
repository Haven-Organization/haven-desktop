/*
 * Haven: a webxdc game's moves kept in the player's account data, so a game needs no room at all.
 * They follow the player to their other devices, but nobody else has them: there's no multiplayer.
 *
 * Account data has no append: each write is the whole log. Moves a game makes while a write is on
 * its way go together in the next. Two devices playing at once can overwrite each other's write, so
 * each puts its own moves back when it sees a log without them (unless the log was reset: each log
 * has an id of its own, and moves of one are never put into another).
 *
 * Writes don't wait to come back over /sync, so the latest is remembered here too: a game opened
 * again before then goes on from it.
 */

import {
    ClientEvent,
    type MatrixClient,
    MatrixError,
    type MatrixEvent,
    safeGetRetryAfterMs,
} from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { isTooLargeError, WEBXDC_MAX_UPDATE_SIZE, WEBXDC_MOVES_TYPE_PREFIX } from "./webxdc";
import { keepUpdate, type KeptUpdate, keptUpdateSize, WebxdcMoves, WebxdcUpdateTooLargeError } from "./WebxdcUpdates";

/** The server has no room left in the player's account data for the game's moves. */
export class WebxdcMovesFullError extends Error {}

const MAX_RATE_LIMIT_RETRIES = 20;
const DEFAULT_RETRY_MS = 5000;

/** A move in the log, with an id of its own, so logs can be told apart and put back together. */
interface LoggedMove extends KeptUpdate {
    id: string;
}

/** The id of a game's first log: the same on every device, as two can start it at once. */
const FIRST_LOG = "0";

interface MovesContent {
    /** The log's id: a reset starts a new log. */
    log: string;
    /** This write's id, to know its echo by. */
    write?: string;
    /** The game's name, for the list of what's kept (Settings > Apps). */
    name?: string;
    updated: number;
    moves: LoggedMove[];
}

// Haven's account data types aren't part of the SDK's closed map of known types.
type UntypedClient = {
    getAccountData(type: string): MatrixEvent | undefined;
    setAccountDataRaw(type: string, content: object): Promise<unknown>;
};
const untyped = (client: MatrixClient): UntypedClient => client as unknown as UntypedClient;

function newId(): string {
    return Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, "0")).join("");
}

function contentFrom(event: MatrixEvent | undefined): MovesContent | undefined {
    const content = event?.getContent<Partial<MovesContent>>();
    if (!content || typeof content.log !== "string" || !Array.isArray(content.moves)) return undefined;
    return {
        log: content.log,
        write: typeof content.write === "string" ? content.write : undefined,
        name: typeof content.name === "string" ? content.name : undefined,
        updated: typeof content.updated === "number" ? content.updated : 0,
        moves: content.moves.filter((move) => !!move && typeof move === "object" && typeof move.id === "string"),
    };
}

export function webxdcMovesType(saveKey: string): string {
    return WEBXDC_MOVES_TYPE_PREFIX + saveKey;
}

/** The latest write of each log (by account data type), and the writes on their way. */
interface Writes {
    last: Map<string, MovesContent>;
    running: Map<string, Promise<void>>;
}
const writesByClient = new WeakMap<MatrixClient, Writes>();

function writesOf(client: MatrixClient): Writes {
    let writes = writesByClient.get(client);
    if (!writes) {
        writes = { last: new Map(), running: new Map() };
        writesByClient.set(client, writes);
    }
    return writes;
}

/** The log as it is now: the server's, or a write from here that hasn't come back yet. */
function currentContent(client: MatrixClient, type: string): MovesContent | undefined {
    const synced = contentFrom(untyped(client).getAccountData(type));
    const written = writesOf(client).last.get(type);
    return written && (!synced || synced.updated < written.updated) ? written : synced;
}

/** The moves kept in the account for a game, oldest first. */
export async function readAccountMoves(client: MatrixClient, saveKey: string): Promise<KeptUpdate[]> {
    const type = webxdcMovesType(saveKey);
    await writesOf(client).running.get(type);
    return (currentContent(client, type)?.moves ?? []).map(({ id: _id, ...kept }) => kept);
}

/** Replaces the moves kept in the account for a game (with none: resets it). */
export async function replaceAccountMoves(
    client: MatrixClient,
    saveKey: string,
    moves: KeptUpdate[],
    name?: string,
): Promise<void> {
    const type = webxdcMovesType(saveKey);
    await writesOf(client).running.get(type);
    const content: MovesContent = {
        log: newId(),
        name,
        updated: Date.now(),
        moves: moves.map((move) => ({ ...move, id: newId() })),
    };
    try {
        await untyped(client).setAccountDataRaw(type, content);
        writesOf(client).last.set(type, content);
    } catch (e) {
        if (isTooLargeError(e)) throw new WebxdcMovesFullError();
        throw e;
    }
}

interface Pending {
    move: LoggedMove;
    kept: () => void;
    failed: (error: unknown) => void;
}

export class AccountWebxdcUpdates extends WebxdcMoves {
    private readonly type: string;
    private log?: string;
    /** Every move of the current log that's been seen, in the log or made here. */
    private readonly seen = new Set<string>();
    /** The whole log as far as this knows: what's on the server, and what's been written here since. */
    private moves: LoggedMove[] = [];
    /** Moves made here that the server took, to put back should another device write over them. */
    private mine = new Map<string, LoggedMove>();
    /** The ids of writes made here: their echoes say nothing new. */
    private readonly writes = new Set<string>();
    private pending: Pending[] = [];
    private writing = false;
    private stopped = false;

    public constructor(
        private readonly client: MatrixClient,
        saveKey: string,
        private readonly name?: string,
    ) {
        super();
        this.type = webxdcMovesType(saveKey);
    }

    public async start(): Promise<void> {
        await writesOf(this.client).running.get(this.type);
        if (this.stopped) return;
        this.client.on(ClientEvent.AccountData, this.onAccountData);
        this.take(currentContent(this.client, this.type));
    }

    public stop(): void {
        this.stopped = true;
        // What's waiting still goes out, but there's no more to follow.
        this.client.off(ClientEvent.AccountData, this.onAccountData);
        super.stop();
    }

    public send(update: unknown): Promise<void> {
        const kept = keepUpdate(update);
        if (!kept) return Promise.resolve();
        if (keptUpdateSize(kept) > WEBXDC_MAX_UPDATE_SIZE) return Promise.reject(new WebxdcUpdateTooLargeError());
        return new Promise((resolve, reject) => {
            this.pending.push({ move: { ...kept, id: newId() }, kept: resolve, failed: reject });
            void this.write();
        });
    }

    private readonly onAccountData = (event: MatrixEvent): void => {
        if (event.getType() === this.type) this.take(contentFrom(event));
    };

    /** The log as the server has it now. */
    private take(content: MovesContent | undefined): void {
        if (!content || (content.write && this.writes.has(content.write))) return;
        if (this.log !== undefined && content.log !== this.log) {
            // Reset, here or on another device. The game running has moves this log doesn't; it starts afresh when it's next opened.
            this.mine.clear();
        }
        this.log = content.log;
        const fresh = content.moves.filter((move) => !this.seen.has(move.id));
        for (const move of fresh) this.seen.add(move.id);

        // Another device's write that didn't have moves made here: put them back.
        const there = new Set(content.moves.map((move) => move.id));
        const missing = [...this.mine.values()].filter((move) => !there.has(move.id));
        this.moves = [...content.moves, ...missing];
        this.deliver(this.append(fresh));
        if (missing.length && !this.stopped) void this.write(true);
    }

    /** Writes the log with the waiting moves, one write at a time. `again` writes it regardless. */
    private write(again = false): Promise<void> {
        if (this.writing) return Promise.resolve();
        this.writing = true;
        const { running } = writesOf(this.client);
        const done = this.writeAll(again).finally(() => {
            if (running.get(this.type) === done) running.delete(this.type);
        });
        running.set(this.type, done);
        return done;
    }

    private async writeAll(again: boolean): Promise<void> {
        try {
            while (this.pending.length || again) {
                again = false;
                const batch = this.pending.splice(0);
                const log = (this.log ??= FIRST_LOG);
                const moves = [...this.moves, ...batch.map(({ move }) => move)];
                const content: MovesContent = { log, write: newId(), name: this.name, updated: Date.now(), moves };
                this.writes.add(content.write!);
                try {
                    await this.put(content);
                } catch (e) {
                    const error = isTooLargeError(e) ? new WebxdcMovesFullError() : e;
                    for (const move of batch) move.failed(error);
                    continue;
                }
                const fresh = batch.filter(({ move }) => !this.seen.has(move.id)).map(({ move }) => move);
                if (this.log === log) {
                    for (const { move } of batch) {
                        this.mine.set(move.id, move);
                        this.seen.add(move.id);
                    }
                    const known = new Set(this.moves.map((move) => move.id));
                    this.moves.push(...batch.map(({ move }) => move).filter((move) => !known.has(move.id)));
                }
                this.deliver(this.append(fresh));
                for (const move of batch) move.kept();
            }
        } finally {
            this.writing = false;
        }
    }

    private async put(content: MovesContent): Promise<void> {
        for (let attempt = 0; ; attempt++) {
            try {
                await untyped(this.client).setAccountDataRaw(this.type, content);
                writesOf(this.client).last.set(this.type, content);
                return;
            } catch (e) {
                if (!(e instanceof MatrixError) || !e.isRateLimitError() || attempt >= MAX_RATE_LIMIT_RETRIES) throw e;
                logger.info("webxdc: writing a game's moves too fast; trying again in a moment");
                await new Promise((resolve) => setTimeout(resolve, safeGetRetryAfterMs(e, DEFAULT_RETRY_MS)));
            }
        }
    }
}
