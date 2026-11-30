// @vitest-environment happy-dom
// Haven: games added to the user's apps - what's stored, games from old links, and where moves go.
import { EventEmitter } from "events";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ClientEvent, KnownMembership, type MatrixClient, MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";

import { PINNED_APPS_EVENT_TYPE, setAppPinned } from "../pinnedApps";
import { APP_SETTINGS_EVENT_TYPE, getAppSettings, setAppSettings } from "../appSettings";
import {
    addGameApp,
    findGameApp,
    findGameAppFor,
    gameMoves,
    gameSaves,
    getGameAppEntries,
    OLD_GAME_APPS_EVENT_TYPE,
    newGameAppId,
    removeGameApp,
    updateGameApp,
    type GameAppEntry,
} from "./gameApps";
import { findGameInRoom, hasMoves, postGame, readMoves, setGameMoves, wouldExposeKey, writeMoves } from "./gameMoves";
import { clearStoredGames, hasSave, listStoredGames, storedGame } from "./gameStorage";

const ROOM_ID = "!room:example.org";
const EVENT_ID = "$game";
const OLD = { room_id: ROOM_ID, event_id: EVENT_ID, game_id: "abc123", name: "Toss the Turtle", room_name: "Games" };
const OLD_ID = `game:${ROOM_ID}/${EVENT_ID}`;
const ENTRY: GameAppEntry = {
    id: newGameAppId("abc"),
    name: "Chess",
    source: { kind: "mxc", url: "mxc://example.org/chess" },
    saveKey: "abc",
    icon: "data:image/png;base64,AAAA",
    fileName: "chess.xdc",
    mimetype: "application/x-webxdc",
    size: 1234,
    origin: { roomId: ROOM_ID, eventId: EVENT_ID, roomName: "Games" },
    defaultMoves: { kind: "account" },
};

type TestClient = MatrixClient & Record<"sendEvent" | "relations" | "uploadContent", ReturnType<typeof vi.fn>>;

/** A client whose account data writes echo straight back, as the homeserver's would. */
function makeClient(): TestClient {
    const emitter = new EventEmitter();
    const accountData = new Map<string, MatrixEvent>();
    const set = async (type: string, content: object): Promise<object> => {
        const ev = new MatrixEvent({ type, content: JSON.parse(JSON.stringify(content)) });
        accountData.set(type, ev);
        emitter.emit(ClientEvent.AccountData, ev);
        return {};
    };
    const roomData = new Map<string, MatrixEvent>();
    const room = { roomId: ROOM_ID, accountData: roomData, getAccountData: (type: string) => roomData.get(type) };
    return Object.assign(emitter, {
        getUserId: () => "@me:example.org",
        getSafeUserId: () => "@me:example.org",
        getRoom: (id: string) => (id === ROOM_ID ? room : null),
        getRooms: () => [room],
        // Not echoed: those writes don't wait for it.
        setRoomAccountData: vi.fn().mockResolvedValue({}),
        getAccountData: (type: string) => accountData.get(type),
        setAccountData: set,
        setAccountDataRaw: set,
        store: { accountData },
        decryptEventIfNeeded: async () => {},
        sendEvent: vi.fn().mockResolvedValue({ event_id: "$new" }),
        uploadContent: vi.fn().mockResolvedValue({ content_uri: "mxc://example.org/uploaded" }),
        relations: vi.fn().mockResolvedValue({ events: [], nextBatch: null }),
    }) as unknown as TestClient;
}

const pinned = (client: MatrixClient): string[] =>
    client.getAccountData(PINNED_APPS_EVENT_TYPE as never)?.getContent()?.pinned ?? [];

describe("game apps", () => {
    let client: TestClient;
    beforeEach(() => {
        client = makeClient();
    });

    it("stores the game, and pins it", async () => {
        await addGameApp(client, ENTRY);
        expect(getGameAppEntries(client)).toEqual([expect.objectContaining(ENTRY)]);
        expect(pinned(client)).toEqual([ENTRY.id]);
        await addGameApp(client, ENTRY);
        expect(getGameAppEntries(client)).toHaveLength(1);
    });

    it("is the same game wherever it's posted", async () => {
        await addGameApp(client, ENTRY);
        const entries = getGameAppEntries(client);
        const post = { roomId: "!other:example.org", eventId: "$other" };
        expect(findGameAppFor(entries, { ...post, saveKey: "abc" })).toBeTruthy();
        expect(findGameAppFor(entries, { ...post, mxc: "mxc://example.org/chess" })).toBeTruthy();
        expect(findGameAppFor(entries, { roomId: ROOM_ID, eventId: EVENT_ID })).toBeTruthy();
        expect(findGameAppFor(entries, { ...post, mxc: "mxc://example.org/go", saveKey: "go" })).toBeUndefined();
        expect(findGameAppFor(entries, post)).toBeUndefined();
    });

    it("keeps an encrypted game's message as where its file is", async () => {
        const source = { kind: "event", roomId: ROOM_ID, eventId: EVENT_ID } as const;
        await addGameApp(client, { ...ENTRY, source });
        expect(getGameAppEntries(client)[0].source).toEqual(source);
    });

    it("updates what's stored, keeping fields it doesn't know", async () => {
        await addGameApp(client, ENTRY);
        await client.setAccountData(
            "software.haven.apps.games" as never,
            {
                games: [
                    {
                        ...(client.getAccountData("software.haven.apps.games" as never)!.getContent()
                            .games[0] as object),
                        future: 1,
                    },
                ],
            } as never,
        );
        await updateGameApp(client, ENTRY.id, { name: "Better Chess" });
        expect(findGameApp(client, ENTRY.id)?.name).toBe("Better Chess");
        expect(client.getAccountData("software.haven.apps.games" as never)!.getContent().games[0].future).toBe(1);
    });

    it("removes the game, its pin and its settings", async () => {
        await addGameApp(client, ENTRY);
        await setAppSettings(client, ENTRY.id, { moves: { kind: "none" } });
        await removeGameApp(client, ENTRY.id);
        expect(getGameAppEntries(client)).toEqual([]);
        expect(pinned(client)).toEqual([]);
        expect(client.getAccountData(APP_SETTINGS_EVENT_TYPE as never)!.getContent().apps).toEqual({});
    });

    it("ignores what isn't a game, and icons that aren't data", async () => {
        await client.setAccountData(
            "software.haven.apps.games" as never,
            {
                games: [
                    null,
                    { id: "x" },
                    { id: "y", name: "Y", source: { mxc: "https://evil.example" } },
                    { id: "z", name: "Z", source: { mxc: "mxc://a/b" }, icon: "https://evil.example/i" },
                ],
            } as never,
        );
        expect(getGameAppEntries(client)).toEqual([expect.objectContaining({ id: "z", icon: undefined })]);
    });

    it("makes two changes at once without losing either", async () => {
        await Promise.all([
            addGameApp(client, ENTRY),
            addGameApp(client, { ...ENTRY, id: newGameAppId("go"), name: "Go" }),
        ]);
        expect(getGameAppEntries(client).map((e) => e.name)).toEqual(["Chess", "Go"]);
    });

    describe("from old links", () => {
        beforeEach(async () => {
            await client.setAccountData(OLD_GAME_APPS_EVENT_TYPE as never, { games: [OLD] } as never);
            await setAppPinned(client, OLD_ID, true);
        });

        it("keeps their ids, so their pins stay, and their moves in their rooms", () => {
            const [entry] = getGameAppEntries(client);
            expect(entry).toMatchObject({ id: OLD_ID, name: OLD.name, source: { kind: "event", eventId: EVENT_ID } });
            expect(gameMoves(client, entry)).toEqual({ kind: "room", roomId: ROOM_ID, eventId: EVENT_ID });
            expect(pinned(client)).toContain(OLD_ID);
        });

        it("survives the first change to the list", async () => {
            await addGameApp(client, ENTRY);
            expect(getGameAppEntries(client).map((e) => e.id)).toEqual([OLD_ID, ENTRY.id]);
            expect(gameMoves(client, getGameAppEntries(client)[0]).kind).toBe("room");
        });

        it("goes when removed, for good", async () => {
            await removeGameApp(client, OLD_ID);
            expect(getGameAppEntries(client)).toEqual([]);
        });

        it("learns its file without its moves moving", async () => {
            await updateGameApp(client, OLD_ID, { saveKey: "abc", source: { kind: "mxc", url: "mxc://a/b" } });
            const [entry] = getGameAppEntries(client);
            expect(entry.source).toEqual({ kind: "mxc", url: "mxc://a/b" });
            expect(gameMoves(client, entry).kind).toBe("room");
        });
    });

    describe("moves", () => {
        it("are in the account until the user says otherwise", async () => {
            expect(gameMoves(client, ENTRY)).toEqual({ kind: "account" });
            const there = { kind: "room", roomId: ROOM_ID, eventId: EVENT_ID } as const;
            await setGameMoves(client, ENTRY.id, there);
            expect(gameMoves(client, ENTRY)).toEqual(there);
            await setGameMoves(client, ENTRY.id, { kind: "none" });
            expect(getAppSettings(client, ENTRY.id).moves).toEqual({ kind: "none" });
        });

        it("are kept nowhere when the game has none, unless the user says otherwise", async () => {
            expect(gameMoves(client, { ...ENTRY, usesMoves: true })).toEqual({ kind: "account" });
            expect(gameMoves(client, { ...ENTRY, usesMoves: false })).toEqual({ kind: "none" });
            const bundledGame: GameAppEntry = { ...ENTRY, id: "bundled:x", bundled: true };
            await setAppSettings(client, "bundled:x", { usesMoves: false });
            expect(gameMoves(client, bundledGame)).toEqual({ kind: "none" });
            await setGameMoves(client, "bundled:x", { kind: "account" });
            expect(gameMoves(client, bundledGame)).toEqual({ kind: "account" });
            await addGameApp(client, { ...ENTRY, usesMoves: false });
            expect(getGameAppEntries(client)[0].usesMoves).toBe(false);
        });

        it("have the user asked again once they choose again", async () => {
            await setAppSettings(client, ENTRY.id, { warnUnkept: false });
            expect(getAppSettings(client, ENTRY.id).warnUnkept).toBe(false);
            await setGameMoves(client, ENTRY.id, { kind: "none" });
            expect(getAppSettings(client, ENTRY.id).warnUnkept).toBeUndefined();
        });

        it("aren't a thing Flash games have", () => {
            expect(gameMoves(client, { ...ENTRY, flash: true })).toEqual({ kind: "none" });
        });

        it("are read from a room oldest first, with several to an event", async () => {
            const event = (content: object): MatrixEvent => new MatrixEvent({ type: "m.x", event_id: "$e", content });
            client.relations
                .mockResolvedValueOnce({
                    events: [event({ updates: [{ payload_json: "3" }, { payload_json: "4" }] })],
                    nextBatch: "more",
                })
                .mockResolvedValueOnce({
                    events: [event({ update: { payload_json: "2" } }), event({ update: { payload_json: "1" } })],
                });
            const moves = await readMoves(client, { kind: "room", roomId: ROOM_ID, eventId: EVENT_ID }, "abc");
            expect(moves.map((move) => move.payload_json)).toEqual(["1", "2", "3", "4"]);
        });

        it("are copied to a room in order, together", async () => {
            const moves = [{ payload_json: "1" }, { payload_json: "2" }, { payload_json: "3" }];
            await writeMoves(client, { kind: "room", roomId: ROOM_ID, eventId: "$new" }, "abc", moves, "Chess");
            const sent = client.sendEvent.mock.calls.flatMap(([, , content]) => content.updates ?? [content.update]);
            expect(sent).toEqual(moves);
            expect(client.sendEvent.mock.calls.every(([, , c]) => c["m.relates_to"].event_id === "$new")).toBe(true);
        });

        it("are copied to the account, replacing those there", async () => {
            await writeMoves(client, { kind: "account" }, "abc", [{ payload_json: "1" }], "Chess");
            expect(await hasMoves(client, { kind: "account" }, "abc")).toBe(true);
            await writeMoves(client, { kind: "account" }, "abc", [{ payload_json: "9" }], "Chess");
            expect(await readMoves(client, { kind: "account" }, "abc")).toEqual([{ payload_json: "9" }]);
        });
    });

    describe("in a room", () => {
        const roomWith = (events: MatrixEvent[], encrypted = false): Room =>
            ({
                roomId: "!new:example.org",
                name: "New",
                getMyMembership: () => KnownMembership.Join,
                hasEncryptionStateEvent: () => encrypted,
                getLiveTimeline: () => ({ getEvents: () => events }),
                findEventById: () => undefined,
            }) as unknown as Room;

        it("is found by its file", () => {
            const post = new MatrixEvent({
                type: "m.room.message",
                event_id: "$posted",
                content: { msgtype: "m.file", url: "mxc://example.org/chess" },
            });
            expect(findGameInRoom(roomWith([post]), ENTRY)).toMatchObject({ kind: "room", eventId: "$posted" });
            expect(findGameInRoom(roomWith([]), ENTRY)).toBeUndefined();
        });

        it("is posted with the file it already has, not uploaded again", async () => {
            expect(await postGame(client, roomWith([]), ENTRY)).toEqual({
                kind: "room",
                roomId: "!new:example.org",
                eventId: "$new",
            });
            expect(client.sendEvent.mock.calls[0][2]).toMatchObject({
                msgtype: "m.file",
                url: "mxc://example.org/chess",
                filename: "chess.xdc",
            });
            expect(client.uploadContent).not.toHaveBeenCalled();
        });

        it("is uploaded when its file is one served with Haven", async () => {
            vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(new Blob(["game"])));
            await postGame(client, roomWith([]), {
                ...ENTRY,
                bundled: true,
                source: { kind: "web", url: "https://app.example.org/games/chess.xdc" },
            });
            expect(client.uploadContent).toHaveBeenCalledTimes(1);
            expect(client.sendEvent.mock.calls[0][2]).toMatchObject({ url: "mxc://example.org/uploaded" });
        });

        it("would give away an encrypted file's key only in an unencrypted room", () => {
            const encrypted: GameAppEntry = { ...ENTRY, source: { kind: "event", roomId: ROOM_ID, eventId: EVENT_ID } };
            expect(wouldExposeKey(client, roomWith([]), encrypted)).toBe(true);
            expect(wouldExposeKey(client, roomWith([], true), encrypted)).toBe(false);
            expect(wouldExposeKey(client, roomWith([]), ENTRY)).toBe(false);
        });
    });

    describe("stored data", () => {
        beforeEach(async () => {
            await client.setAccountData(
                "software.haven.webxdc.save.abc" as never,
                { updated: 1, data: { a: "1" } } as never,
            );
            await client.setAccountData(
                "software.haven.webxdc.save.file" as never,
                { updated: 1, url: "mxc://a/b", name: "Big" } as never,
            );
            await client.setAccountData("software.haven.webxdc.save.empty" as never, { updated: 1, data: {} } as never);
            await client.setAccountData(
                "software.haven.webxdc.moves.abc" as never,
                { log: "0", moves: [{ id: "x", payload_json: "1" }] } as never,
            );
            await addGameApp(client, ENTRY);
        });

        it("is listed by game, less what's been emptied", () => {
            const games = listStoredGames(client);
            expect(games.map((game) => game.saveKey).sort()).toEqual(["abc", "file"]);
            expect(games.find((game) => game.saveKey === "abc")).toMatchObject({
                name: "Chess",
                moveCount: 1,
                saveInFile: false,
            });
            expect(games.find((game) => game.saveKey === "file")).toMatchObject({ name: "Big", saveInFile: true });
        });

        it("in rooms is listed and cleared apart from the account's", async () => {
            const room = client.getRoom(ROOM_ID)!;
            const type = "software.haven.webxdc.save.abc";
            room.accountData.set(type, new MatrixEvent({ type, content: { updated: 2, data: { b: "22" } } }));
            const inRoom = storedGame(client, "abc").filter((game) => game.location.kind === "room");
            expect(inRoom).toHaveLength(1);
            expect(storedGame(client, "abc")).toHaveLength(2);
            await clearStoredGames(client, inRoom, { save: true, moves: true });
            expect(client.setRoomAccountData).toHaveBeenCalledWith(
                ROOM_ID,
                type,
                expect.objectContaining({ data: {} }),
            );
            // Known at once, though it hasn't come back over sync.
            expect(await hasSave(client, "abc", { kind: "room", roomId: ROOM_ID })).toBe(false);
            expect(await hasSave(client, "abc", { kind: "account" })).toBe(true);
        });

        it("has the game's save where the user says", async () => {
            expect(gameSaves(client, ENTRY)).toEqual({ kind: "account" });
            await setAppSettings(client, ENTRY.id, { saves: { kind: "room", roomId: ROOM_ID } });
            expect(gameSaves(client, ENTRY)).toEqual({ kind: "room", roomId: ROOM_ID });
        });

        it("can be cleared, moves alone or everything", async () => {
            await clearStoredGames(client, storedGame(client, "abc"), { save: false, moves: true });
            expect(listStoredGames(client).find((game) => game.saveKey === "abc")).toMatchObject({ movesBytes: 0 });
            await clearStoredGames(client, storedGame(client, "abc"), { save: true, moves: true });
            expect(listStoredGames(client).map((game) => game.saveKey)).toEqual(["file"]);
        });
    });
});
