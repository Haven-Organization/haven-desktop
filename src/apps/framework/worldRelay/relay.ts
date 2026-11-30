/*
 * Haven - the world relay: lets an app the host bundles (Buzzar) act as the user in 3D worlds without
 * signing in. The app asks for named actions, below; Haven checks each one (policy.ts), asks the user
 * about those that matter, and does it itself. The access token, encryption keys, OpenID tokens and
 * every room that isn't a world stay in Haven. Anything not listed is refused.
 *
 * Events are passed on from what Haven has already synced, so the app has no sync of its own.
 */

import {
    ClientEvent,
    Direction,
    EventType,
    KnownMembership,
    MatrixError,
    Method,
    RoomEvent,
    RoomMemberEvent,
    RoomStateEvent,
    type MatrixClient,
    type MatrixEvent,
    type Room,
    type RoomMember,
} from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { readAccountData } from "../accountData";
import {
    ACCOUNT_DATA_MAX,
    accountDataTypeOf,
    aliasOrRoomIdOf,
    AVATAR_KEY,
    CALL_MEMBER_TYPE,
    callMemberContent,
    callMemberKey,
    canSeeAccountData,
    canSeeState,
    canSeeTimeline,
    chatContent,
    eventIdOf,
    instanceOf,
    isFromScript,
    isObject,
    isPublicHost,
    joinRulesContent,
    LEGACY_AVATAR_KEY,
    limited,
    liveKitRoomName,
    liveKitServiceOf,
    mxcOf,
    newWorld,
    optionalText,
    plainCopy,
    policyRuleContent,
    powerLevelChanges,
    quoted,
    RateLimit,
    type RawEvent,
    refuse,
    RelayError,
    ROOM_POINTERS,
    roomIdOf,
    type RoomKind,
    saysLiveKitService,
    serverNameOf,
    stateRule,
    text,
    userIdOf,
    visibleEvent,
    WORLD_TYPE,
} from "./policy";

type Content = Record<string, unknown>;

export interface Question {
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    /** Offers "Don't ask again", which is passed to `remember`. */
    remember?: () => void;
    /** "Don't ask again" counts for Cancel instead. */
    rememberOnCancel?: boolean;
}

export interface LogEntry {
    at: number;
    action: string;
    detail?: string;
    ok: boolean;
}

/** What outlives a connection, so connecting again starts none of it afresh. */
export class RelayRecord {
    public readonly limit = new RateLimit();
    public readonly log: LogEntry[] = [];
    public uploaded = 0;
    /** Calls being left for an app that went away: joining again waits for that. */
    public leaving: Promise<unknown> = Promise.resolve();
    private downloading = 0;
    private readonly queue: (() => void)[] = [];

    /** Waits until there's room for another download. */
    public async downloadTurn(): Promise<void> {
        if (this.downloading >= DOWNLOADS_AT_ONCE) {
            if (this.queue.length >= DOWNLOADS_WAITING) refuse("Too many downloads at once");
            // The one that ends hands its place over.
            return new Promise((resolve) => this.queue.push(resolve));
        }
        this.downloading++;
    }

    public downloadDone(): void {
        const next = this.queue.shift();
        if (next) next();
        else this.downloading--;
    }
}

export interface RelayOptions {
    record?: RelayRecord;
    /** The app's name, for questions. */
    appName: string;
    ask(question: Question): Promise<boolean>;
    /** Sends the app something it didn't ask for. */
    push(update: Content): void;
    /** Whether the user said not to be asked about joining public worlds, and remembers that. */
    skipPublicJoins?: { get(): boolean; set(): void };
}

export interface RelayResult {
    result: unknown;
    /** Buffers to hand over rather than copy. */
    transfer?: Transferable[];
}

const LOG_LENGTH = 200;
const UPLOAD_MAX = 100 * 1024 * 1024;
const UPLOAD_TOTAL_MAX = 1024 * 1024 * 1024;
const DOWNLOAD_MAX = 500 * 1024 * 1024;
const TIMELINE_LENGTH = 30;
const SFU_TIMEOUT_MS = 15_000;
const SYNC_TIMEOUT_MS = 10_000;
const JOIN_CHECK_MS = 10 * 60_000;
const DOWNLOADS_AT_ONCE = 12;
const DOWNLOADS_WAITING = 2000;
const SCRIPT_GRANTS = "software.haven.world.script_grants";
const SPACE = "software.haven.world.space";
const EXPLORE_SERVERS = "software.haven.world.explore_servers";

const PER_MINUTE: Record<string, number> = {
    "chat.send": 60,
    "chat.typing": 60,
    "media.download": 1200,
    "media.thumbnail": 1200,
    "media.upload": 60,
    "call.membership": 60,
    "profile.get": 600,
    "world.leave": 10,
    "world.join": 20,
    "explore.state": 120,
};
const PER_MINUTE_DEFAULT = 240;

export class WorldRelay {
    private currentId: string | null = null;
    private readonly done = new Set<string>();
    private readonly delayIds = new Set<string>();
    /** The calls the app is in: the membership's key, and its world. */
    private readonly inCalls = new Map<string, string>();
    /** Worlds found in Explore, whose picture may be looked at. */
    private readonly found = new Set<string>();
    private readonly record: RelayRecord;
    private exploreServers?: unknown;
    private stopped = false;

    private readonly actions: Record<string, (params: Content) => Promise<unknown>>;

    public constructor(
        private readonly client: MatrixClient,
        private readonly options: RelayOptions,
    ) {
        this.record = options.record ?? new RelayRecord();
        this.actions = {
            "session": () => this.session(),
            "world.enter": (p) => this.enter(p),
            "world.members": async (p) => ({ events: await this.members(this.world(p.room_id)) }),
            "world.messages": (p) => this.messages(p),
            "world.join": (p) => this.join(p),
            "world.leave": (p) => this.leave(p),
            "world.create": (p) => this.create(p),
            "world.set_state": (p) => this.setState(p),
            "world.set_avatar": (p) => this.setWorldAvatar(p),
            "world.invite": (p) => this.invite(p),
            "world.kick": (p) => this.moderate("kick", p),
            "world.ban": (p) => this.moderate("ban", p),
            "world.unban": (p) => this.moderate("unban", p),
            "space.create": () => this.createSpace(),
            "space.set_child": (p) => this.setSpaceChild(p),
            "chat.send": (p) => this.send(p),
            "chat.typing": (p) => this.typing(p),
            "chat.redact": (p) => this.redact(p),
            "call.membership": (p) => this.callMembership(p),
            "call.delayed": (p) => this.delayed(p),
            "call.livekit": (p) => this.liveKit(p),
            "account.get": (p) => this.accountData(p),
            "account.set": (p) => this.setAccountData(p),
            "profile.get": (p) => this.profile(p),
            "profile.set_avatar": (p) => this.setProfileAvatar(p),
            "block.list": () => Promise.resolve({ user_ids: this.client.getIgnoredUsers() }),
            "block.set": (p) => this.block(p),
            "explore.list": (p) => this.explore(p),
            "explore.summary": (p) => this.summary(p),
            "explore.state": (p) => this.publicWorldState(p),
            "media.download": (p) => this.download(p, false),
            "media.thumbnail": (p) => this.download(p, true),
            "media.upload": (p) => this.upload(p),
        };
        this.listen();
    }

    public get log(): LogEntry[] {
        return this.record.log;
    }

    /** Does what the app asked, or throws a RelayError. */
    public async run(action: unknown, params: unknown): Promise<RelayResult> {
        if (this.stopped) refuse("Not connected");
        const name = typeof action === "string" ? action : "";
        if (!Object.prototype.hasOwnProperty.call(this.actions, name)) refuse("Not allowed");
        this.record.limit.take(name, PER_MINUTE[name] ?? PER_MINUTE_DEFAULT);
        let ok = false;
        let detail: string | undefined;
        try {
            const copy = this.copy(name, params);
            if (typeof copy.room_id === "string") detail = copy.room_id.slice(0, 80);
            const result = await this.actions[name](copy);
            // It may have been turned off while the user was asked or the server answered.
            this.live();
            ok = true;
            const buffer = isObject(result) && result.data instanceof ArrayBuffer ? result.data : undefined;
            return { result, transfer: buffer ? [buffer] : undefined };
        } catch (e) {
            if (e instanceof RelayError) throw e;
            if (e instanceof MatrixError) {
                throw new RelayError(e.errcode ?? "M_UNKNOWN", e.data?.error ?? "Request failed", e.httpStatus ?? 500);
            }
            logger.warn(`World relay: ${name} failed`, e);
            throw new RelayError("M_UNKNOWN", "Request failed", 500);
        } finally {
            if (!name.startsWith("media.") && name !== "profile.get" && name !== "chat.typing") {
                this.log.push({ at: Date.now(), action: name, detail, ok });
                if (this.log.length > LOG_LENGTH) this.log.shift();
            }
        }
    }

    /** What was sent, as plain data, apart from the file of an upload. */
    private copy(name: string, params: unknown): Content {
        if (!isObject(params)) return {};
        if (name !== "media.upload") return plainCopy(params) as Content;
        const { data, ...rest } = params;
        if (!(data instanceof ArrayBuffer)) return refuse("Bad file");
        return { ...(plainCopy(rest) as Content), data };
    }

    /** Throws once it's been turned off: before anything that changes something. */
    private live(): void {
        if (this.stopped) refuse("Not connected");
    }

    public stop(): void {
        if (this.stopped) return;
        this.stopped = true;
        const { client } = this;
        client.off(RoomStateEvent.Events, this.onState);
        client.off(RoomEvent.Timeline, this.onTimeline);
        client.off(RoomEvent.TimelineReset, this.onTimelineReset);
        client.off(RoomEvent.MyMembership, this.onMembership);
        client.off(RoomMemberEvent.Typing, this.onTyping);
        client.off(ClientEvent.AccountData, this.onAccountData);
        this.leaveCalls();
    }

    /** Leaves the calls the app is still in: once it's gone, nothing of it does. */
    private leaveCalls(): void {
        const left = [...this.inCalls].map(([key, roomId]) =>
            this.client
                .sendStateEvent(roomId, CALL_MEMBER_TYPE as never, {} as never, key)
                .catch((e) => logger.warn("World relay: couldn't leave a call", e)),
        );
        this.inCalls.clear();
        if (left.length) this.record.leaving = Promise.all([this.record.leaving, ...left]);
    }

    // ---- Rooms ----

    /** What kind of room the app may know this one as, by the room's own create event. */
    private kindOf(room: Room): RoomKind | undefined {
        if (room.hasEncryptionStateEvent()) return undefined;
        if (room.getType() === WORLD_TYPE) return "world";
        if (room.getType() !== "m.space") return undefined;
        const pointer = readAccountData(this.client, "software.haven.world.space")?.room_id;
        return pointer === room.roomId && this.isOwn(room) ? "space" : undefined;
    }

    private isOwn(room: Room): boolean {
        return room.currentState.getStateEvents(EventType.RoomCreate, "")?.getSender() === this.me;
    }

    private get me(): string {
        return this.client.getSafeUserId();
    }

    /** A world the user is in. */
    private world(roomId: unknown): Room {
        const room = this.client.getRoom(roomIdOf(roomId));
        if (!room || this.kindOf(room) !== "world" || room.getMyMembership() !== KnownMembership.Join) {
            return refuse("That isn't a world you're in");
        }
        return room;
    }

    /** The world the app says the user is in now. */
    private current(roomId: unknown): Room {
        const room = this.world(roomId);
        return room.roomId === this.currentId ? room : refuse("That isn't the world you're in now");
    }

    /** A room for a question: what it calls itself can be anything, so with its ID. */
    private nameOf(room: Room): string {
        return `${quoted(room.name)} (${room.roomId.slice(0, 80)})`;
    }

    /** Waits for sync to bring a room just joined or made, and for what it says it is. */
    private async synced(roomId: string, timeoutMs = SYNC_TIMEOUT_MS): Promise<Room | undefined> {
        for (const end = Date.now() + timeoutMs; Date.now() < end;) {
            const room = this.client.getRoom(roomId);
            if (
                room?.getMyMembership() === KnownMembership.Join &&
                room.currentState.getStateEvents("m.room.create", "")
            ) {
                return room;
            }
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return undefined;
    }

    /**
     * Leaves a room just joined if it turns out not to be a world, even when the app has gone or been
     * turned off meanwhile, or the room takes long to come. Resolves to whether it is one, once known.
     */
    private async checkJoined(roomId: string): Promise<boolean> {
        const room = await this.synced(roomId, JOIN_CHECK_MS);
        if (!room) {
            logger.warn(`World relay: ${roomId} never came`);
            return false;
        }
        if (this.kindOf(room) === "world") return true;
        await this.client.leave(roomId);
        return false;
    }

    private pushRoom(room: Room): void {
        const snapshot = this.snapshot(room);
        if (snapshot) this.options.push({ kind: "room", room: snapshot });
    }

    private async ask(question: Question): Promise<void> {
        if (!(await this.options.ask(question))) refuse("You said no");
        this.live();
    }

    /** Asks about this kind of thing the first time only, until the app is opened again. */
    private async askOnce(key: string, question: Question): Promise<void> {
        if (this.done.has(key)) return;
        await this.ask(question);
        this.done.add(key);
    }

    private raw(event: MatrixEvent): RawEvent {
        return visibleEvent(event.getEffectiveEvent() as RawEvent);
    }

    /** A room's state as the app sees it. Members only as asked: worlds can have thousands. */
    private state(room: Room, kind: RoomKind, allMembers: boolean): RawEvent[] {
        const events: RawEvent[] = [];
        const inCall = new Set<string>([this.me]);
        for (const event of room.currentState.getStateEvents(CALL_MEMBER_TYPE)) {
            const sender = event.getSender();
            if (sender && Object.keys(event.getContent()).length) inCall.add(sender);
        }
        for (const [type, byKey] of room.currentState.events) {
            if (!canSeeState(kind, type)) continue;
            for (const [key, event] of byKey) {
                if (type === EventType.RoomMember && !allMembers && !inCall.has(key)) continue;
                events.push(this.raw(event));
            }
        }
        return events;
    }

    private async members(room: Room): Promise<RawEvent[]> {
        await room.loadMembersIfNeeded();
        return room.currentState.getStateEvents(EventType.RoomMember).map((event) => this.raw(event));
    }

    private timeline(room: Room): RawEvent[] {
        return room
            .getLiveTimeline()
            .getEvents()
            .filter(
                (event) => canSeeTimeline(event.getType()) && !event.status && !event.isState() && !event.isEncrypted(),
            )
            .slice(-TIMELINE_LENGTH)
            .map((event) => this.raw(event));
    }

    private snapshot(room: Room): Content | undefined {
        const membership = room.getMyMembership();
        const kind = this.kindOf(room);
        if (membership === KnownMembership.Join && kind) {
            return { room_id: room.roomId, membership, kind, state: this.state(room, kind, false) };
        }
        // An invite says what it's to in its stripped state.
        if (membership === KnownMembership.Invite && room.getType() === WORLD_TYPE) {
            return {
                room_id: room.roomId,
                membership,
                kind: "world",
                state: this.state(room, "world", true),
            };
        }
        return undefined;
    }

    private async session(): Promise<Content> {
        const { client } = this;
        const accountData: Content[] = [];
        for (const [type, event] of client.store.accountData) {
            if (canSeeAccountData(type)) accountData.push({ type, content: event.getContent() });
        }
        const user = client.getUser(this.me);
        const capabilities = client.getCachedCapabilities() as Content | undefined;
        const delayed = capabilities?.["m.delayed_events"] ?? capabilities?.["org.matrix.msc4140.delayed_events"];
        return {
            user_id: this.me,
            device_id: client.getDeviceId(),
            display_name: user?.displayName,
            avatar_url: user?.avatarUrl,
            delayed_events: await client.doesServerSupportUnstableFeature("org.matrix.msc4140").catch(() => false),
            // What the server says of them, if it does: how long they can be put off.
            delayed_events_capability: isObject(delayed)
                ? { max_delay_ms: delayed.max_delay_ms, max_scheduled: delayed.max_scheduled }
                : undefined,
            livekit: await this.ownLiveKitService().then((service) => !!service),
            rooms: client
                .getRooms()
                .map((room) => this.snapshot(room))
                .filter(Boolean),
            account_data: accountData,
            ignored: client.getIgnoredUsers(),
        };
    }

    private async enter({ room_id: roomId }: Content): Promise<Content> {
        if (roomId === null) {
            this.currentId = null;
            return {};
        }
        const room = this.world(roomId);
        this.currentId = room.roomId;
        await room.loadMembersIfNeeded();
        return {
            state: this.state(room, "world", true),
            timeline: this.timeline(room),
            prev_batch: room.getLiveTimeline().getPaginationToken(Direction.Backward),
        };
    }

    private async messages({ room_id: roomId, from }: Content): Promise<Content> {
        const room = this.current(roomId);
        const response = await this.client.createMessagesRequest(
            room.roomId,
            text(from, "position", 4096),
            TIMELINE_LENGTH,
            Direction.Backward,
        );
        return {
            chunk: (response.chunk as unknown as RawEvent[])
                .filter((event) => canSeeTimeline(event.type) && event.state_key === undefined)
                .map(visibleEvent),
            start: response.start,
            end: response.end,
        };
    }

    // ---- Joining, leaving, making ----

    private async join({ room: target, via }: Content): Promise<Content> {
        const { client } = this;
        const idOrAlias = aliasOrRoomIdOf(target);
        const viaServers = Array.isArray(via) ? via.slice(0, 5).map(serverNameOf) : [];
        const summary = await client.getRoomSummary(idOrAlias, viaServers).catch(() => undefined);
        const roomId = summary ? roomIdOf(summary.room_id) : idOrAlias.startsWith("!") ? idOrAlias : undefined;
        if (!roomId || (idOrAlias.startsWith("!") && roomId !== idOrAlias)) return refuse("That world can't be found");
        const known = client.getRoom(roomId);
        if (known?.getMyMembership() === KnownMembership.Join) return { room_id: this.world(roomId).roomId };
        const invited = known?.getMyMembership() === KnownMembership.Invite;
        // Looked at before anything is joined. An invite's own word counts only where there's no other.
        const type = summary ? summary.room_type : invited ? known.getType() : undefined;
        if (type !== WORLD_TYPE || summary?.encryption) return refuse("That isn't a world");
        // Servers the app names could say anything of the room, so its word isn't enough to not ask.
        const isPublic = summary?.join_rule === "public" && !viaServers.length;
        const skip = this.options.skipPublicJoins;
        if (!(isPublic && skip?.get())) {
            await this.ask({
                title: "Join this world?",
                message:
                    `${this.options.appName} wants to join ${quoted(summary?.name ?? known?.name)} (${roomId.slice(0, 80)}) ` +
                    `as you.${invited ? " You were invited to it." : ""}`,
                confirmLabel: "Join",
                remember: isPublic && skip ? (): void => skip.set() : undefined,
            });
        }
        this.live();
        await client.joinRoom(roomId, { viaServers });
        const check = this.checkJoined(roomId);
        check.catch((e) => logger.error(`World relay: couldn't leave ${roomId}`, e));
        if (!(await check)) return refuse("That isn't a world");
        const room = client.getRoom(roomId);
        if (room) this.pushRoom(room);
        return { room_id: roomId };
    }

    private async leave({ room_id: roomId }: Content): Promise<Content> {
        const id = roomIdOf(roomId);
        const room = this.client.getRoom(id);
        const invited = room?.getMyMembership() === KnownMembership.Invite;
        if (!room || (invited ? room.getType() !== WORLD_TYPE : this.kindOf(room) !== "world")) {
            return refuse("That isn't a world");
        }
        const admin = (room.getMember(this.me)?.powerLevel ?? 0) >= 50 || this.isOwn(room);
        const alone = room.getJoinedMemberCount() <= 1;
        if (invited || admin || alone || room.getJoinRule() !== "public") {
            await this.ask({
                title: invited ? "Decline an invite?" : "Leave this world?",
                message:
                    `${this.options.appName} wants to ${invited ? "decline the invite to" : "leave"} ${this.nameOf(room)}.` +
                    (!invited && (admin || alone)
                        ? " You help run it or are the only one in it: it may be lost for good."
                        : " You may need an invite to come back."),
                confirmLabel: invited ? "Decline" : "Leave",
                danger: true,
            });
        }
        this.live();
        await this.client.leave(id);
        if (this.currentId === id) this.currentId = null;
        return {};
    }

    private async create(params: Content): Promise<Content> {
        const world = newWorld(params);
        await this.ask({
            title: "Make a world?",
            message:
                `${this.options.appName} wants to make a ${world.isPublic ? "public" : "private"} world called ` +
                `${quoted(world.name)}` +
                (world.alias
                    ? `, with the address ${quoted(`#${world.alias}:${this.client.getDomain()}`, 120)}.`
                    : "."),
            confirmLabel: "Make World",
        });
        const { room_id: roomId } = await this.client.createRoom({
            name: world.name,
            topic: world.topic,
            room_alias_name: world.alias,
            preset: (world.isPublic ? "public_chat" : "private_chat") as never,
            creation_content: { type: WORLD_TYPE },
            initial_state: world.initialState as never,
            power_level_content_override: world.powerLevels as never,
        });
        // The user has just said what goes in it.
        this.done.add(`edit:${roomId}`);
        this.done.add(`made:${roomId}`);
        const room = await this.synced(roomId);
        if (room) this.pushRoom(room);
        return { room_id: roomId };
    }

    private async createSpace(): Promise<Content> {
        await this.ask({
            title: "Make a Buzzar space?",
            message: `${this.options.appName} wants to make a private space to keep your worlds in.`,
            confirmLabel: "Make Space",
        });
        const { room_id: roomId } = await this.client.createRoom({
            name: "Buzzar",
            topic: "Your Buzzar worlds. Buzzar adds the worlds you create and join here.",
            preset: "private_chat" as never,
            creation_content: { type: "m.space" },
            power_level_content_override: {
                events_default: 100,
                state_default: 100,
                invite: 100,
                kick: 100,
                ban: 100,
                redact: 100,
            },
        });
        this.done.add(`space:${roomId}`);
        await this.synced(roomId);
        return { room_id: roomId };
    }

    private async setSpaceChild({ room_id: spaceId, child_id: child, content }: Content): Promise<unknown> {
        const space = this.client.getRoom(roomIdOf(spaceId));
        if (!space || this.kindOf(space) !== "space") return refuse("That isn't your Buzzar space");
        const given = limited(content, "Space entry", 4096);
        const childId = roomIdOf(child);
        if (Object.keys(given).length) this.world(childId);
        return this.client.sendStateEvent(space.roomId, "m.space.child" as never, given as never, childId);
    }

    // ---- Changing worlds ----

    private async setState({ room_id: roomId, type, state_key: key, content }: Content): Promise<unknown> {
        const room = this.world(roomId);
        const stateType = text(type, "state type");
        const stateKey = optionalText(key, "state key", 512) ?? "";
        const rule = stateRule(stateType, stateKey);
        const name = this.nameOf(room);
        const app = this.options.appName;
        let next: Content = limited(content, "World state", 60 * 1024);
        if (rule === "edit") {
            await this.askOnce(`edit:${room.roomId}`, {
                title: "Change this world?",
                message:
                    `${app} wants to change ${name}: its name, picture, scene, scripts or settings. Scripts run for ` +
                    `everyone who enters. You won't be asked about this world again until ${app} is opened again.`,
                confirmLabel: "Allow Changes",
            });
        } else if (stateType === EventType.RoomJoinRules) {
            const rules = joinRulesContent(next);
            next = rules.content;
            const rooms = rules.allowedRooms.map((id) => {
                const room = this.client.getRoom(id);
                return room ? this.nameOf(room) : id.slice(0, 80);
            });
            const who =
                next.join_rule === "public"
                    ? "anyone"
                    : `people who are invited${rooms.length ? `, and everyone in:\n\n${rooms.join("\n")}` : ""}`;
            await this.ask({
                title: "Change who can join?",
                message: `${app} wants to change who can join ${name} to: ${who}`,
                confirmLabel: "Change",
                danger: true,
            });
        } else if (stateType === EventType.RoomPowerLevels) {
            const levels = (): Content =>
                room.currentState.getStateEvents(EventType.RoomPowerLevels, "")?.getContent() ?? {};
            const before = levels();
            const was = JSON.stringify(before);
            const changes = powerLevelChanges(before, next, this.me);
            if (!changes.lines.length) return {};
            next = changes.content;
            await this.ask({
                title: "Change permissions?",
                message: `${app} wants to change permissions in ${name}:\n\n${changes.lines.join("\n")}`,
                confirmLabel: "Change",
                danger: true,
            });
            if (JSON.stringify(levels()) !== was) return refuse("The permissions changed meanwhile");
        } else {
            next = policyRuleContent(next, stateKey);
            const add = Object.keys(next).length > 0;
            // Lifting one is about who it's about now, whatever its key says.
            const now = room.currentState.getStateEvents(stateType, stateKey)?.getContent().entity;
            if (!add && typeof now !== "string") return refuse("There's no such rule");
            const entity = quoted(add ? next.entity : now, 255);
            const what = stateType.endsWith(".server") ? "the server" : "the user";
            await this.ask({
                title: add ? "Add a ban rule?" : "Remove a ban rule?",
                message: `${app} wants to ${add ? "ban" : "lift the ban on"} ${what} ${entity} in ${name}.`,
                confirmLabel: add ? "Ban" : "Remove Rule",
                danger: true,
            });
        }
        this.live();
        return this.client.sendStateEvent(room.roomId, stateType as never, next as never, stateKey);
    }

    private avatarContent(value: unknown): Content | undefined {
        if (value === undefined || value === null) return undefined;
        return limited(value, "Avatar", 8 * 1024);
    }

    private askAvatar(): Promise<void> {
        return this.askOnce("avatar", {
            title: "Change your avatar?",
            message: `${this.options.appName} wants to change the 3D avatar people see you as. Your profile picture stays.`,
            confirmLabel: "Allow",
        });
    }

    private async setWorldAvatar({ room_id: roomId, avatar }: Content): Promise<unknown> {
        const room = this.world(roomId);
        const next = this.avatarContent(avatar);
        await this.askAvatar();
        // The rest of the member event is what it was, from the server rather than from the app.
        const current = await this.client.getStateEvent(room.roomId, EventType.RoomMember, this.me);
        if (current.membership !== KnownMembership.Join) return refuse("You aren't in that world");
        const { [AVATAR_KEY]: _old, [LEGACY_AVATAR_KEY]: _legacy, ...rest } = current as Content;
        const content = next ? { ...rest, [AVATAR_KEY]: next } : rest;
        return this.client.sendStateEvent(room.roomId, EventType.RoomMember as never, content as never, this.me);
    }

    private async setProfileAvatar({ avatar }: Content): Promise<Content> {
        const next = this.avatarContent(avatar);
        await this.askAvatar();
        if (next) await this.client.setExtendedProfileProperty(AVATAR_KEY, next);
        else await this.client.deleteExtendedProfileProperty(AVATAR_KEY);
        return {};
    }

    private async invite({ room_id: roomId, user_id: userId }: Content): Promise<unknown> {
        const room = this.world(roomId);
        const user = userIdOf(userId);
        await this.ask({
            title: "Invite someone?",
            message: `${this.options.appName} wants to invite ${user} to ${this.nameOf(room)}.`,
            confirmLabel: "Invite",
        });
        return this.client.invite(room.roomId, user);
    }

    private async moderate(what: "kick" | "ban" | "unban", params: Content): Promise<unknown> {
        const room = this.world(params.room_id);
        const user = userIdOf(params.user_id);
        const reason = optionalText(params.reason, "reason", 512);
        const verb = { kick: "remove", ban: "ban", unban: "unban" }[what];
        await this.ask({
            title: { kick: "Remove someone?", ban: "Ban someone?", unban: "Unban someone?" }[what],
            message:
                `${this.options.appName} wants to ${verb} ${user} ${what === "kick" ? "from" : "in"} ${this.nameOf(room)}.` +
                (reason ? `\n\nReason: ${quoted(reason, 200)}` : ""),
            confirmLabel: { kick: "Remove", ban: "Ban", unban: "Unban" }[what],
            danger: what !== "unban",
        });
        if (what === "unban") return this.client.unban(room.roomId, user);
        return this.client[what](room.roomId, user, reason);
    }

    // ---- Chat ----

    private async send({ room_id: roomId, content, txn_id: txnId }: Content): Promise<unknown> {
        const room = this.current(roomId);
        const message = chatContent(
            content,
            (id) => !!room.findEventById(id),
            (id) => room.getMember(id)?.membership === KnownMembership.Join,
        );
        if (isFromScript(message)) {
            await this.ask({
                title: "Send this message?",
                message: `A script in ${this.nameOf(room)} wants to send this as you:\n\n${quoted(message.body, 500)}`,
                confirmLabel: "Send",
            });
        }
        // Straight to the server: the SDK's own sending has a queue and local echoes, which the app has too.
        const path = `/rooms/${encodeURIComponent(room.roomId)}/send/m.room.message/${encodeURIComponent(
            `relay${text(txnId, "transaction ID", 64)}`,
        )}`;
        return this.client.http.authedRequest(Method.Put, path, undefined, message);
    }

    private async typing({ room_id: roomId, typing }: Content): Promise<unknown> {
        return this.client.sendTyping(this.current(roomId).roomId, typing === true, 20_000);
    }

    private async redact({ room_id: roomId, event_id: eventId, reason }: Content): Promise<unknown> {
        const room = this.current(roomId);
        const id = eventIdOf(eventId);
        const found = room.findEventById(id);
        const event: RawEvent = found
            ? (found.getEffectiveEvent() as RawEvent)
            : ((await this.client.fetchRoomEvent(room.roomId, id)) as RawEvent);
        if (!canSeeTimeline(event.type)) refuse("That isn't a message");
        const why = optionalText(reason, "reason", 512);
        await this.ask({
            title: "Remove a message?",
            message:
                `${this.options.appName} wants to remove this message from ${quoted(event.sender, 120)} in ` +
                `${this.nameOf(room)}:\n\n${quoted(event.content?.body, 200)}${why ? `\n\nReason: ${quoted(why, 200)}` : ""}`,
            confirmLabel: "Remove",
            danger: true,
        });
        return this.client.redactEvent(room.roomId, id, undefined, { reason: why });
    }

    // ---- Calls ----

    private async callMembership({ room_id: roomId, instance, content, delay }: Content): Promise<unknown> {
        const deviceId = this.client.getDeviceId()!;
        const next = callMemberContent(content, deviceId);
        // Leaving a call is always fine; being in one is for the world the user is in.
        const room = Object.keys(next).length ? this.current(roomId) : this.world(roomId);
        const key = callMemberKey(this.me, deviceId, instance);
        if (delay === undefined) {
            await this.record.leaving;
            this.live();
            // Before it's sent, so that it's left even if the app goes meanwhile.
            if (Object.keys(next).length) this.inCalls.set(key, room.roomId);
            else this.inCalls.delete(key);
            return this.client.sendStateEvent(room.roomId, CALL_MEMBER_TYPE as never, next as never, key);
        }
        if (typeof delay !== "number" || !(delay > 0 && delay <= 86_400_000)) return refuse("Bad delay");
        if (Object.keys(next).length) return refuse("Only leaving can be put off");
        const response = await this.client._unstable_sendDelayedStateEvent(
            room.roomId,
            { delay },
            CALL_MEMBER_TYPE as never,
            next as never,
            key,
        );
        if ("delay_id" in response) this.delayIds.add(response.delay_id);
        return response;
    }

    private async delayed({ delay_id: delayId, action }: Content): Promise<unknown> {
        const id = text(delayId, "delay ID", 255);
        if (!this.delayIds.has(id)) return refuse("That isn't this app's");
        if (action === "restart") return this.client._unstable_restartScheduledDelayedEvent(id);
        if (action !== "cancel" && action !== "send") return refuse("Not allowed");
        const result =
            action === "cancel"
                ? await this.client._unstable_cancelScheduledDelayedEvent(id)
                : await this.client._unstable_sendScheduledDelayedEvent(id);
        this.delayIds.delete(id);
        return result;
    }

    /** The LiveKit service the user's homeserver offers. */
    private async ownLiveKitService(): Promise<string | undefined> {
        const wellKnown = this.client.getClientWellKnown() ?? (await this.client.waitForClientWellKnown());
        const foci: unknown = (wellKnown as Content | undefined)?.["org.matrix.msc4143.rtc_foci"];
        if (!Array.isArray(foci)) return undefined;
        const focus = foci.find((f) => isObject(f) && f.type === "livekit");
        return liveKitServiceOf(focus?.livekit_service_url);
    }

    /** A pass for the world's call. The service gets an OpenID token, so it isn't always ours to choose for the user. */
    private async liveKit({ room_id: roomId, instance, service }: Content): Promise<Content> {
        const room = this.current(roomId);
        const sfuRoom = liveKitRoomName(room.roomId, instanceOf(instance));
        const own = await this.ownLiveKitService();
        const address = service === undefined ? own : liveKitServiceOf(service);
        if (!address) return refuse("There's no LiveKit service to use");
        if (address !== own) {
            // Only one a call in this world is really on, and not something on the user's own network.
            const by = room.currentState
                .getStateEvents(CALL_MEMBER_TYPE)
                .find((event) => {
                    const sender = event.getSender();
                    // Not our own, which the app writes, nor what someone who has left put there.
                    const here =
                        sender && sender !== this.me && room.getMember(sender)?.membership === KnownMembership.Join;
                    return here && saysLiveKitService(event.getContent(), address);
                })
                ?.getSender();
            if (!by || !isPublicHost(address)) return refuse("That LiveKit service can't be used");
            await this.askOnce(`livekit:${address}`, {
                title: "Use another server for this call?",
                message:
                    `The call in ${this.nameOf(room)}, with ${quoted(by, 120)} in it, runs on:\n\n${quoted(address, 200)}\n\n` +
                    "That isn't your homeserver's. Joining gives that server a short-lived proof of who you are. Whoever " +
                    "runs it can't read your messages or use your account, but until it runs out they could use it to " +
                    "sign in as you on services that accept it, such as bridge widgets. They can also hear the call.",
                confirmLabel: "Join",
            });
        }
        const openIdToken = await this.client.getOpenIdToken();
        this.live();
        const response = await fetch(`${address}/sfu/get`, {
            method: "POST",
            // The token is for this address only: a redirect would carry it to another.
            redirect: "error",
            credentials: "omit",
            signal: AbortSignal.timeout(SFU_TIMEOUT_MS),
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                room: sfuRoom,
                openid_token: openIdToken,
                device_id: this.client.getDeviceId(),
            }),
        }).catch(() => undefined);
        if (!response) throw new RelayError("M_UNKNOWN", "The LiveKit service couldn't be reached.", 502);
        if (!response.ok) {
            throw new RelayError("M_UNKNOWN", `The LiveKit service refused the call (${response.status}).`, 502);
        }
        const reply = await response.text().catch(() => "");
        let body: unknown;
        try {
            body = reply.length <= 64 * 1024 ? JSON.parse(reply) : undefined;
        } catch {
            // Said below.
        }
        if (!isObject(body) || typeof body.url !== "string" || typeof body.jwt !== "string") {
            throw new RelayError("M_UNKNOWN", "The LiveKit service sent an unexpected reply.", 502);
        }
        return { url: body.url, jwt: body.jwt, service: address };
    }

    // ---- Settings, profiles, blocking ----

    private async accountData({ type }: Content): Promise<unknown> {
        const content = await this.client.getAccountDataFromServer(accountDataTypeOf(type) as never);
        if (!content) throw new RelayError("M_NOT_FOUND", "Account data not found", 404);
        return content;
    }

    private async setAccountData({ type, content }: Content): Promise<unknown> {
        const dataType = accountDataTypeOf(type);
        const next = limited(content, "Settings", ACCOUNT_DATA_MAX);
        const kind = ROOM_POINTERS[dataType];
        const same = JSON.stringify(readAccountData(this.client, dataType)?.room_id) === JSON.stringify(next.room_id);
        const { appName } = this.options;
        if (kind === "space" && next.room_id !== undefined && !same) {
            // A space becomes the Buzzar space by this very setting, so only one made here may.
            if (!this.done.has(`space:${roomIdOf(next.room_id)}`)) refuse("That room can't be used for this");
        } else if (kind === "world" && next.room_id !== undefined && !same) {
            const room = this.world(next.room_id);
            if (!this.done.has(`made:${room.roomId}`)) {
                await this.ask({
                    title: "Change your Home World?",
                    message: `${appName} wants ${this.nameOf(room)} to be the world you start in.`,
                    confirmLabel: "Change",
                });
            }
        }
        if (dataType === SCRIPT_GRANTS) {
            await this.ask({
                title: "Change what worlds' scripts may do?",
                message:
                    `${appName} wants to save which worlds' scripts may read the chat or post as you. ` +
                    "Only allow this if you just changed it yourself.",
                confirmLabel: "Save",
                danger: true,
            });
        } else {
            await this.askOnce("settings", {
                title: "Save settings to your account?",
                message: `${appName} wants to keep its settings, like your avatars and items, in your account.`,
                confirmLabel: "Allow",
            });
        }
        this.live();
        const response = await this.client.setAccountDataRaw(dataType as never, next as never);
        // Used before sync brings it back.
        if (dataType === EXPLORE_SERVERS) this.exploreServers = next.servers;
        return response;
    }

    private async profile({ user_id: userId }: Content): Promise<Content> {
        const user = userIdOf(userId);
        const known =
            user === this.me ||
            this.client.getIgnoredUsers().includes(user) ||
            this.client.getRooms().some((room) => this.kindOf(room) === "world" && !!room.getMember(user));
        if (!known) return refuse("They aren't in a world with you");
        const profile = (await this.client.getProfileInfo(user)) as Content;
        const keys = [
            "displayname",
            "avatar_url",
            AVATAR_KEY,
            LEGACY_AVATAR_KEY,
            "m.pronouns",
            "io.fsky.nyx.pronouns",
            "chat.commet.profile_banner",
            "m.banner_url",
        ];
        return Object.fromEntries(keys.filter((key) => key in profile).map((key) => [key, profile[key]]));
    }

    private async block({ user_id: userId, blocked }: Content): Promise<Content> {
        const user = userIdOf(userId);
        if (user === this.me) return refuse("That's you");
        await this.ask({
            title: blocked === true ? "Block someone?" : "Unblock someone?",
            message:
                blocked === true
                    ? `${this.options.appName} wants to block ${user}. Their messages are hidden everywhere, in Haven too.`
                    : `${this.options.appName} wants to unblock ${user}.`,
            confirmLabel: blocked === true ? "Block" : "Unblock",
            danger: blocked === true,
        });
        const others = this.client.getIgnoredUsers().filter((id) => id !== user);
        await this.client.setIgnoredUsers(blocked === true ? [...others, user] : others);
        return {};
    }

    // ---- Explore ----

    private async explore({ server, search, since }: Content): Promise<Content> {
        const name = server === undefined ? undefined : serverNameOf(server).toLowerCase();
        const saved = this.exploreServers ?? readAccountData(this.client, EXPLORE_SERVERS)?.servers;
        const allowed = [this.client.getDomain(), ...(Array.isArray(saved) ? saved : [])];
        if (name && !allowed.some((server) => typeof server === "string" && server.toLowerCase() === name)) {
            return refuse("That isn't one of your Explore servers");
        }
        const response = await this.client.publicRooms({
            server: name,
            limit: 30,
            since: optionalText(since, "position", 4096),
            filter: {
                room_types: [WORLD_TYPE as never],
                generic_search_term: optionalText(search, "search", 255),
            },
        });
        // Some servers ignore the type they're asked for.
        const chunk = response.chunk.filter((room) => room.room_type === WORLD_TYPE);
        for (const room of chunk) this.found.add(room.room_id);
        return { chunk, next_batch: response.next_batch };
    }

    private async summary({ room: target, via }: Content): Promise<Content> {
        const servers = Array.isArray(via) ? via.slice(0, 5).map(serverNameOf) : [];
        const summary = await this.client.getRoomSummary(aliasOrRoomIdOf(target), servers).catch(() => undefined);
        // The same for a room that isn't there and one that isn't a world.
        if (summary?.room_type !== (WORLD_TYPE as never) || summary.encryption) {
            throw new RelayError("M_NOT_FOUND", "World not found", 404);
        }
        this.found.add(summary.room_id);
        const keys = ["room_id", "name", "topic", "avatar_url", "canonical_alias", "num_joined_members", "room_type"];
        const more = ["join_rule", "world_readable", "guest_can_join", "membership", "room_version"];
        const given = summary as unknown as Content;
        return Object.fromEntries([...keys, ...more].filter((key) => key in given).map((key) => [key, given[key]]));
    }

    /** The scene of a world found in Explore that the user may not be in, for its picture. */
    private async publicWorldState({ room_id: roomId }: Content): Promise<Content> {
        const id = roomIdOf(roomId);
        const room = this.client.getRoom(id);
        const inOther = room?.getMyMembership() === KnownMembership.Join && this.kindOf(room) !== "world";
        const content =
            this.found.has(id) && !inOther
                ? await this.client.getStateEvent(id, WORLD_TYPE, "").catch(() => undefined)
                : undefined;
        if (!content) throw new RelayError("M_NOT_FOUND", "World not found", 404);
        return content;
    }

    // ---- Media ----

    private async download(params: Content, thumbnail: boolean): Promise<Content> {
        const [server, id] = mxcOf(params.mxc).slice("mxc://".length).split("/");
        const size = (value: unknown): number => Math.min(2048, Math.max(1, Math.round(Number(value) || 256)));
        const query = thumbnail
            ? {
                  width: size(params.width),
                  height: size(params.height),
                  method: params.method === "crop" ? "crop" : "scale",
              }
            : undefined;
        const path = `/media/${thumbnail ? "thumbnail" : "download"}/${encodeURIComponent(server)}/${encodeURIComponent(id)}`;
        await this.record.downloadTurn();
        try {
            this.live();
            const blob = await this.client.http.authedRequest<Blob>(Method.Get, path, query, undefined, {
                prefix: "/_matrix/client/v1",
                rawResponseBody: true,
            });
            if (blob.size > DOWNLOAD_MAX) return refuse("That file is too big");
            return { data: await blob.arrayBuffer(), type: blob.type };
        } finally {
            this.record.downloadDone();
        }
    }

    private async upload({ data, name, type }: Content): Promise<Content> {
        if (!(data instanceof ArrayBuffer)) return refuse("Bad file");
        if (data.byteLength > UPLOAD_MAX || this.record.uploaded + data.byteLength > UPLOAD_TOTAL_MAX) {
            return refuse("That's too much to upload");
        }
        const fileName = optionalText(name, "file name", 255);
        await this.askOnce("upload", {
            title: "Upload files?",
            message:
                `${this.options.appName} wants to upload ${fileName ? quoted(fileName) : "a file"} (${Math.ceil(data.byteLength / 1024)} KB) ` +
                `to your homeserver as you. You won't be asked again until ${this.options.appName} is opened again.`,
            confirmLabel: "Allow Uploads",
        });
        this.record.uploaded += data.byteLength;
        const blob = new Blob([data], {
            type: optionalText(type, "file type", 127) ?? "application/octet-stream",
        });
        const response = await this.client.uploadContent(blob, { name: fileName, type: blob.type });
        return { content_uri: response.content_uri };
    }

    // ---- What's passed on ----

    private listen(): void {
        const { client } = this;
        client.on(RoomStateEvent.Events, this.onState);
        client.on(RoomEvent.Timeline, this.onTimeline);
        client.on(RoomEvent.TimelineReset, this.onTimelineReset);
        client.on(RoomEvent.MyMembership, this.onMembership);
        client.on(RoomMemberEvent.Typing, this.onTyping);
        client.on(ClientEvent.AccountData, this.onAccountData);
    }

    private readonly onState = (event: MatrixEvent): void => {
        const room = this.client.getRoom(event.getRoomId());
        if (!room || room.getMyMembership() !== KnownMembership.Join) return;
        const kind = this.kindOf(room);
        if (!kind || !canSeeState(kind, event.getType())) return;
        if (
            event.getType() === EventType.RoomMember &&
            room.roomId !== this.currentId &&
            event.getStateKey() !== this.me
        ) {
            return;
        }
        this.options.push({ kind: "state", room_id: room.roomId, event: this.raw(event) });
    };

    private readonly onTimeline = (
        event: MatrixEvent,
        room: Room | undefined,
        toStart: boolean | undefined,
        _removed: boolean,
        data: { liveEvent?: boolean; timeline?: unknown },
    ): void => {
        // Filtered copies of the timeline say the same things again.
        if (data.timeline && data.timeline !== room?.getLiveTimeline()) return;
        if (event.isEncrypted()) return;
        if (!room || toStart || !data.liveEvent || room.roomId !== this.currentId || event.isState()) return;
        if (event.status || !canSeeTimeline(event.getType()) || this.kindOf(room) !== "world") return;
        if (room.getMyMembership() !== KnownMembership.Join) return;
        this.options.push({ kind: "timeline", room_id: room.roomId, event: this.raw(event) });
    };

    private readonly onTimelineReset = (room: Room | undefined): void => {
        if (room && room.roomId === this.currentId) this.options.push({ kind: "reset", room_id: room.roomId });
    };

    /** Once sync has finished with the room: its state, and so its type, can come after the membership. */
    private readonly onMembership = (room: Room): void => {
        if (room.roomId === this.currentId && room.getMyMembership() !== KnownMembership.Join) this.currentId = null;
        setTimeout(() => {
            if (this.stopped) return;
            if (this.snapshot(room)) this.pushRoom(room);
            else if (room.getType() === WORLD_TYPE) this.options.push({ kind: "gone", room_id: room.roomId });
        }, 100);
    };

    private readonly onTyping = (_event: MatrixEvent, member: RoomMember): void => {
        const room = this.client.getRoom(member.roomId);
        if (!room || member.roomId !== this.currentId || this.kindOf(room) !== "world") return;
        const typing = room.currentState.getMembers();
        const userIds = typing.filter((m) => m.typing).map((m) => m.userId);
        this.options.push({ kind: "typing", room_id: member.roomId, user_ids: userIds });
    };

    private readonly onAccountData = (event: MatrixEvent): void => {
        if (event.getType() === "m.ignored_user_list") {
            this.options.push({ kind: "ignored", user_ids: this.client.getIgnoredUsers() });
        } else if (canSeeAccountData(event.getType())) {
            this.options.push({
                kind: "account_data",
                type: event.getType(),
                content: event.getContent(),
            });
            // The Buzzar space is known by this setting.
            const space = event.getType() === SPACE ? this.client.getRoom(event.getContent().room_id) : null;
            if (space) this.pushRoom(space);
        }
    };
}
