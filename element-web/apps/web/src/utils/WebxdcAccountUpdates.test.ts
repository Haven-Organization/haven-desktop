/*
 * Haven: tests for a webxdc game's moves kept in account data.
 */

// @vitest-environment happy-dom

import { EventEmitter } from "events";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { ClientEvent, type MatrixClient, MatrixError, MatrixEvent } from "matrix-js-sdk/src/matrix";

import {
    AccountWebxdcUpdates,
    readAccountMoves,
    replaceAccountMoves,
    WebxdcMovesFullError,
} from "./WebxdcAccountUpdates";

const TYPE = "software.haven.webxdc.moves.abc";

/** The user's account data, as a server has it. */
class Server {
    public content?: Record<string, any>;
    public readonly devices: Device[] = [];

    public syncAll(): void {
        for (const device of this.devices) device.sync();
    }
}

/** One of the user's devices. It sees writes, its own too, only when it syncs. */
class Device {
    private synced?: MatrixEvent;
    private readonly emitter = new EventEmitter();
    public readonly put = vi.fn(async (_type: string, content: Record<string, any>) => {
        this.server.content = JSON.parse(JSON.stringify(content));
        return {};
    });
    public readonly client: MatrixClient;

    public constructor(private readonly server: Server) {
        server.devices.push(this);
        this.client = Object.assign(this.emitter, {
            getAccountData: () => this.synced,
            setAccountDataRaw: this.put,
        }) as unknown as MatrixClient;
    }

    public sync(): void {
        if (!this.server.content) return;
        this.synced = new MatrixEvent({ type: TYPE, content: this.server.content });
        this.emitter.emit(ClientEvent.AccountData, this.synced);
    }

    public async open(): Promise<AccountWebxdcUpdates> {
        const moves = new AccountWebxdcUpdates(this.client, "abc", "Chess");
        await moves.start();
        return moves;
    }
}

const payloads = (moves: AccountWebxdcUpdates): unknown[] => moves.since(0).map((update) => update.payload);
const onServer = (server: Server): unknown[] =>
    (server.content?.moves ?? []).map((move: { payload_json: string }) => JSON.parse(move.payload_json));

describe("AccountWebxdcUpdates", () => {
    let server: Server;
    let device: Device;

    beforeEach(() => {
        server = new Server();
        device = new Device(server);
    });

    it("keeps moves, and gives them back to the game in order", async () => {
        const moves = await device.open();
        const seen: unknown[] = [];
        moves.onUpdates((updates) => seen.push(...updates.map((update) => [update.serial, update.payload])));
        await moves.send({ payload: { x: 1.5 }, summary: "one" });
        await moves.send({ payload: 2 });
        server.syncAll();
        expect(seen).toEqual([
            [1, { x: 1.5 }],
            [2, 2],
        ]);
        expect(onServer(server)).toEqual([{ x: 1.5 }, 2]);
        expect(server.content?.name).toBe("Chess");
    });

    it("writes moves made while a write is on its way together", async () => {
        const moves = await device.open();
        await Promise.all([1, 2, 3].map((payload) => moves.send({ payload })));
        expect(device.put).toHaveBeenCalledTimes(2);
        expect(onServer(server)).toEqual([1, 2, 3]);
    });

    it("goes on from a write that hasn't come back over sync yet", async () => {
        const first = await device.open();
        await first.send({ payload: 1 });
        first.stop();
        const second = await device.open();
        expect(payloads(second)).toEqual([1]);
        await second.send({ payload: 2 });
        expect(onServer(server)).toEqual([1, 2]);
    });

    it("waits for a write still on its way when the game is opened again", async () => {
        const first = await device.open();
        void first.send({ payload: 1 });
        first.stop();
        expect(payloads(await device.open())).toEqual([1]);
    });

    it("puts back its moves when another device writes over them", async () => {
        const other = new Device(server);
        const mine = await device.open();
        const theirs = await other.open();
        await mine.send({ payload: "mine" });
        await theirs.send({ payload: "theirs" }); // Hasn't seen mine.
        expect(onServer(server)).toEqual(["theirs"]);
        server.syncAll();
        await vi.waitFor(() => expect(onServer(server).sort()).toEqual(["mine", "theirs"]));
        server.syncAll();
        expect(payloads(mine).sort()).toEqual(["mine", "theirs"]);
        expect(payloads(theirs).sort()).toEqual(["mine", "theirs"]);
        // And they settle: nothing more to write.
        const writes = device.put.mock.calls.length + other.put.mock.calls.length;
        server.syncAll();
        await Promise.resolve();
        expect(device.put.mock.calls.length + other.put.mock.calls.length).toBe(writes);
    });

    it("doesn't bring moves back after a reset on another device", async () => {
        const other = new Device(server);
        const moves = await device.open();
        await moves.send({ payload: 1 });
        server.syncAll();
        await replaceAccountMoves(other.client, "abc", []);
        server.syncAll();
        await Promise.resolve();
        expect(onServer(server)).toEqual([]);
        await moves.send({ payload: 2 });
        expect(onServer(server)).toEqual([2]);
    });

    it("says when there's no space left", async () => {
        const moves = await device.open();
        device.put.mockRejectedValueOnce(new MatrixError({ errcode: "M_TOO_LARGE" }, 413));
        await expect(moves.send({ payload: 1 })).rejects.toBeInstanceOf(WebxdcMovesFullError);
        expect(payloads(moves)).toEqual([]);
        await moves.send({ payload: 2 });
        expect(onServer(server)).toEqual([2]);
    });

    it("writes again when the server says it was too soon", async () => {
        vi.useFakeTimers();
        try {
            const moves = await device.open();
            device.put.mockRejectedValueOnce(new MatrixError({ errcode: "M_LIMIT_EXCEEDED", retry_after_ms: 50 }, 429));
            const sent = moves.send({ payload: 1 });
            await vi.advanceTimersByTimeAsync(100);
            await sent;
            expect(onServer(server)).toEqual([1]);
        } finally {
            vi.useRealTimers();
        }
    });

    it("can be read and replaced apart from a game", async () => {
        await replaceAccountMoves(device.client, "abc", [{ payload_json: "1" }, { payload_json: "2", summary: "two" }]);
        expect(await readAccountMoves(device.client, "abc")).toEqual([
            { payload_json: "1" },
            { payload_json: "2", summary: "two" },
        ]);
    });
});
