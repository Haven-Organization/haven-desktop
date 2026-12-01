/*
 * Haven - what the world relay (relay.ts) lets its app see and send. Pure checks, with nothing of
 * the app's taken on trust: anything not named here is refused.
 */

export const WORLD_TYPE = "org.matrix.msc3815.world";
export const CALL_MEMBER_TYPE = "org.matrix.msc3401.call.member";
export const AVATAR_KEY = "software.haven.world.avatar";
export const LEGACY_AVATAR_KEY = "software.haven.avatar";

type Content = Record<string, unknown>;

export class RelayError extends Error {
    public constructor(
        public readonly errcode: string,
        message: string,
        public readonly status = 403,
    ) {
        super(message);
    }
}

export const refuse = (message: string): never => {
    throw new RelayError("M_FORBIDDEN", message);
};
const bad = (message: string): never => {
    throw new RelayError("M_INVALID_PARAM", message, 400);
};

export function isObject(value: unknown): value is Content {
    return !!value && typeof value === "object" && !Array.isArray(value);
}

export function text(value: unknown, what: string, max = 1024): string {
    if (typeof value !== "string" || !value || value.length > max) return bad(`Bad ${what}`);
    return value;
}

export function optionalText(value: unknown, what: string, max = 1024): string | undefined {
    return value === undefined || value === null || value === "" ? undefined : text(value, what, max);
}

function matching(pattern: RegExp, what: string): (value: unknown) => string {
    return (value) => {
        const s = text(value, what, 512);
        return pattern.test(s) ? s : bad(`Bad ${what}`);
    };
}

// No slashes, so none can be anything but one part of a path, which the SDK encodes as well. Printable
// ASCII only, as they're shown in questions.
export const roomIdOf = matching(/^![!"$-.0-9:;<=>@A-Z[\]^_`a-z{|}~]+$/, "room ID");
export const aliasOrRoomIdOf = matching(/^[!#][^\s/?\\]+$/, "room");
// Printable ASCII only: shown in questions as it is.
export const userIdOf = matching(/^@[!"$-.0-9;->@-[\]-~]*:[A-Za-z0-9.\-[\]:]+$/, "user ID");
export const eventIdOf = matching(/^\$[^\s/?#\\]+$/, "event ID");
export const serverNameOf = matching(/^[A-Za-z0-9.\-[\]:]{1,255}$/, "server name");
export const mxcOf = matching(/^mxc:\/\/(?!\.{1,2}\/)[A-Za-z0-9.\-[\]:]+\/[A-Za-z0-9_-]+$/, "media address");
export const instanceOf = matching(/^[A-Za-z0-9_-]{1,64}$/, "instance");

const COPY_MAX = 256 * 1024;

/** Half a character is shown one way in a question and sent another. */
function whole(s: string): string {
    return /\p{Cs}/u.test(s) ? bad("Bad text") : s;
}

/**
 * A copy made of nothing but plain objects, arrays, text, finite numbers, true, false and null: what's
 * checked is exactly what's sent. Messages between windows can carry more (a Blob or a boxed Number
 * looks empty or harmless, but isn't sent that way), and that's refused.
 */
export function plainCopy(value: unknown): unknown {
    let left = COPY_MAX;
    const spend = (size: number): void => {
        left -= size;
        if (left < 0) bad("Request is too big");
    };
    const copy = (v: unknown, depth: number): unknown => {
        spend(8);
        if (depth > 32) return bad("Request is too deep");
        if (v === null || typeof v === "boolean") return v;
        if (typeof v === "string") {
            spend(v.length * 2);
            return whole(v);
        }
        if (typeof v === "number") return Number.isFinite(v) ? v : bad("Bad number");
        if (Array.isArray(v)) {
            spend(v.length * 8);
            return Array.from(v, (item) => copy(item === undefined ? null : item, depth + 1));
        }
        const proto: unknown = v && typeof v === "object" ? Object.getPrototypeOf(v) : undefined;
        if (proto !== null && proto !== Object.prototype) return bad("Bad request");
        const out: Content = {};
        for (const [key, item] of Object.entries(v as Content)) {
            if (key === "__proto__") return bad("Bad request");
            whole(key);
            spend(key.length * 2);
            if (item !== undefined) out[key] = copy(item, depth + 1);
        }
        return out;
    };
    return copy(value, 0);
}

/** `value` must already be a {@link plainCopy}. */
export function limited(value: unknown, what: string, maxBytes: number): Content {
    if (!isObject(value)) return bad(`Bad ${what}`);
    if (new TextEncoder().encode(JSON.stringify(value)).length > maxBytes) return bad(`${what} is too big`);
    return value;
}

/** Text from somewhere else, for a question: one line, its own direction, not too long, in quotes. */
export function quoted(value: unknown, max = 60): string {
    const s = (typeof value === "string" ? value : "")
        // Control, formatting (bidi, zero-width, tags), line and paragraph separators, combining floods.
        .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}]/gu, " ")
        .replace(/(\p{M}{2})\p{M}+/gu, "$1")
        .replace(/["\u201c\u201d]/g, "'")
        .replace(/\s+/g, " ")
        .trim();
    const chars = [...s];
    return `\u201c${chars.length > max ? `${chars.slice(0, max).join("")}\u2026` : s}\u201d`;
}

// ---- What can be seen ----

const READABLE_STATE = new Set([
    "m.room.create",
    "m.room.canonical_alias",
    "m.room.tombstone",
    "m.room.encryption",
    "m.room.history_visibility",
    "m.room.guest_access",
    "m.room.member",
    "m.room.name",
    "m.room.topic",
    "m.room.avatar",
    "m.room.join_rules",
    "m.room.power_levels",
    "m.policy.rule.user",
    "m.policy.rule.server",
    WORLD_TYPE,
    "software.haven.world.rules",
    "software.haven.world.call",
    "software.haven.world.map",
    "software.haven.world.moderation",
    "software.haven.world.moderation_bot",
    "org.matrix.msc3401.call",
    CALL_MEMBER_TYPE,
]);
/** State of the Buzzar space, the one room that isn't a world. */
const READABLE_SPACE_STATE = new Set([
    "m.room.create",
    "m.room.name",
    "m.room.avatar",
    "m.room.member",
    "m.room.power_levels",
    "m.space.child",
]);
const READABLE_TIMELINE = new Set(["m.room.message", "m.sticker", "m.room.redaction"]);

export type RoomKind = "world" | "space";

export function canSeeState(kind: RoomKind, type: string): boolean {
    return (kind === "world" ? READABLE_STATE : READABLE_SPACE_STATE).has(type);
}

export function canSeeTimeline(type: string): boolean {
    return READABLE_TIMELINE.has(type);
}

const MEMBER_KEYS = ["membership", "displayname", "avatar_url", "reason", AVATAR_KEY, LEGACY_AVATAR_KEY];

export interface RawEvent {
    type: string;
    state_key?: string;
    content?: Content;
    sender?: string;
    event_id?: string;
    room_id?: string;
    origin_server_ts?: number;
    redacts?: string;
    unsigned?: Content;
}

/** An event as it's handed over: only the fields named here. */
export function visibleEvent(raw: RawEvent): RawEvent {
    let content = isObject(raw.content) ? raw.content : {};
    if (raw.type === "m.room.member") {
        content = Object.fromEntries(MEMBER_KEYS.filter((key) => key in content).map((key) => [key, content[key]]));
    }
    return {
        type: raw.type,
        ...(raw.state_key === undefined ? {} : { state_key: raw.state_key }),
        content,
        sender: raw.sender,
        event_id: raw.event_id,
        room_id: raw.room_id,
        origin_server_ts: raw.origin_server_ts,
        ...(raw.redacts ? { redacts: raw.redacts } : {}),
        ...(typeof raw.unsigned?.age === "number" ? { unsigned: { age: raw.unsigned.age } } : {}),
    };
}

// ---- Account data ----

const ACCOUNT_DATA = new Set([
    "software.haven.world.avatars",
    "software.haven.world.items",
    "software.haven.world.item_keys",
    "software.haven.world.item_clones",
    "software.haven.world.explore_servers",
    "software.haven.world.script_grants",
    "software.haven.world.space",
    "org.matrix.msc3815.world.home",
    "io.thirdroom.onboarding",
]);
/** Ones that name a room, which has to be one the app may use. */
export const ROOM_POINTERS: Record<string, RoomKind> = {
    "software.haven.world.space": "space",
    "org.matrix.msc3815.world.home": "world",
};
export const ACCOUNT_DATA_MAX = 64 * 1024;

export function accountDataTypeOf(value: unknown): string {
    const type = text(value, "account data type");
    return ACCOUNT_DATA.has(type) ? type : refuse("This account data isn't for this app");
}

export function canSeeAccountData(type: string): boolean {
    return ACCOUNT_DATA.has(type);
}

// ---- Sending ----

const MESSAGE_TYPES = new Set(["m.text", "m.emote", "m.notice", "m.image", "m.video", "m.audio", "m.file"]);
const MESSAGE_KEYS = ["msgtype", "body", "format", "formatted_body", "url", "info", "filename"];

/**
 * A message for the world's chat, with only the fields named here. `isInRoom` says whether an event
 * is in the same room, for what it may reply to or edit, and `isMember` who it may mention.
 */
export function chatContent(
    value: unknown,
    isInRoom: (eventId: string) => boolean,
    isMember: (userId: string) => boolean,
): Content {
    const given = limited(value, "Message", 60 * 1024);
    const message = messageFields(given);

    const relates = given["m.relates_to"];
    if (isObject(relates)) {
        const reply = isObject(relates["m.in_reply_to"]) ? relates["m.in_reply_to"].event_id : undefined;
        const edits = relates.rel_type === "m.replace" ? relates.event_id : undefined;
        for (const id of [reply, edits]) {
            if (id !== undefined && !(typeof id === "string" && isInRoom(id)))
                refuse("That message isn't in this world");
        }
        if (edits) {
            message["m.relates_to"] = { rel_type: "m.replace", event_id: edits };
            message["m.new_content"] = messageFields(limited(given["m.new_content"], "Edit", 60 * 1024));
        } else if (reply) {
            message["m.relates_to"] = { "m.in_reply_to": { event_id: reply } };
        }
    }

    // Always there, so that servers don't look for "@room" in the text.
    const mentions = isObject(given["m.mentions"]) ? given["m.mentions"].user_ids : undefined;
    const users = Array.isArray(mentions)
        ? mentions.filter((id): id is string => typeof id === "string" && isMember(id)).slice(0, 20)
        : [];
    message["m.mentions"] = users.length ? { user_ids: users } : {};
    return message;
}

function messageFields(given: Content): Content {
    const message: Content = {};
    for (const key of MESSAGE_KEYS) if (key in given) message[key] = given[key];
    if (!MESSAGE_TYPES.has(message.msgtype as string)) return refuse("This kind of message isn't allowed");
    text(message.body, "message", 60 * 1024);
    if ("url" in message) mxcOf(message.url);
    if (isObject(given["software.haven.world.via_script"])) {
        message["software.haven.world.via_script"] = given["software.haven.world.via_script"];
    }
    return message;
}

/** Whether a message says a world's script sent it. */
export function isFromScript(content: unknown): boolean {
    return isObject(content) && "software.haven.world.via_script" in content;
}

export type StateRule = "edit" | "ask";

const EDITABLE_STATE: Record<string, StateRule> = {
    "m.room.name": "edit",
    "m.room.topic": "edit",
    "m.room.avatar": "edit",
    [WORLD_TYPE]: "edit",
    "software.haven.world.rules": "edit",
    "software.haven.world.call": "edit",
    "software.haven.world.map": "edit",
    "software.haven.world.moderation": "edit",
    "m.room.join_rules": "ask",
    "m.room.power_levels": "ask",
    "m.policy.rule.user": "ask",
    "m.policy.rule.server": "ask",
};

/** How changing a world's state of this type is asked about: once ("edit") or every time ("ask"). */
export function stateRule(type: string, stateKey: string): StateRule {
    const rule = Object.prototype.hasOwnProperty.call(EDITABLE_STATE, type) ? EDITABLE_STATE[type] : undefined;
    if (!rule) return refuse("This part of a world can't be changed here");
    if (!type.startsWith("m.policy.rule.") && stateKey !== "") return refuse("Bad state key");
    return rule;
}

export function joinRulesContent(value: unknown): { content: Content; allowedRooms: string[] } {
    const given = limited(value, "Join rule", 8 * 1024);
    if (given.join_rule === "public" || given.join_rule === "invite") {
        return { content: { join_rule: given.join_rule }, allowedRooms: [] };
    }
    if (given.join_rule === "restricted" && Array.isArray(given.allow) && given.allow.length <= 5) {
        const allowedRooms = given.allow.map((entry) =>
            isObject(entry) && entry.type === "m.room_membership" ? roomIdOf(entry.room_id) : refuse("Bad join rule"),
        );
        const allow = allowedRooms.map((room_id) => ({ type: "m.room_membership", room_id }));
        return { content: { join_rule: "restricted", allow }, allowedRooms };
    }
    return refuse("This join rule isn't allowed");
}

/** A ban rule, which has to be kept under its own entity's key: another's would replace that one. */
export function policyRuleContent(value: unknown, stateKey: string): Content {
    const given = limited(value, "Rule", 8 * 1024);
    if (!Object.keys(given).length) return {};
    const entity = text(given.entity, "entity", 255);
    if (stateKey !== `rule:${entity}`) return refuse("Bad state key");
    if (given.recommendation !== "m.ban") return refuse("This kind of rule isn't allowed");
    const reason = optionalText(given.reason, "reason", 512);
    return { entity, recommendation: "m.ban", ...(reason ? { reason } : {}) };
}

const LEVELS = ["ban", "kick", "invite", "redact", "state_default", "events_default"];
const level = (value: unknown): number =>
    typeof value === "number" && Number.isInteger(value) && Math.abs(value) <= 1000
        ? value
        : bad("Bad permission level");
const levelIn = (levels: unknown, key: string): number | undefined => {
    const own = isObject(levels) && Object.prototype.hasOwnProperty.call(levels, key) ? levels[key] : undefined;
    return typeof own === "number" ? own : undefined;
};

const MAX_CHANGES = 12;

/**
 * Every difference a change of permissions makes, a line each, for the question. Refuses one that
 * lowers an admin or me, changes what everyone else starts with, or is too long to be read.
 */
export function powerLevelChanges(before: Content, after: unknown, me: string): { content: Content; lines: string[] } {
    const given = limited(after, "Permissions", 60 * 1024);
    const lines: string[] = [];
    const content: Content = {};
    const base = levelIn(before, "users_default") ?? 0;
    const known = ["users", "events", "notifications", "users_default", ...LEVELS];
    for (const key of new Set([...Object.keys(before), ...Object.keys(given)])) {
        if (known.includes(key)) continue;
        // Others' own (Synapse has "historical"): kept as they are.
        if (JSON.stringify(before[key]) !== JSON.stringify(given[key])) refuse("This permission can't be changed here");
        content[key] = before[key];
    }
    // Old rooms can have levels written as text, which can't be compared here.
    for (const levels of [before, before.users, before.events, before.notifications]) {
        if (isObject(levels) && Object.values(levels).some((v) => typeof v === "string")) {
            refuse("This world's permissions can't be changed here");
        }
    }
    if ((given.users_default === undefined ? 0 : level(given.users_default)) !== base) {
        refuse("What everyone starts with can't be changed here");
    }
    if (base !== 0 || given.users_default !== undefined) content.users_default = base;

    const users = given.users === undefined ? {} : isObject(given.users) ? given.users : bad("Bad permissions");
    content.users = users;
    for (const id of new Set([...Object.keys((before.users as object) ?? {}), ...Object.keys(users)])) {
        const from = levelIn(before.users, id) ?? base;
        const to = Object.prototype.hasOwnProperty.call(users, id) ? level(users[id]) : base;
        if (from === to) continue;
        if (to < from && (id === me || from >= 100)) refuse("An admin's permissions can't be lowered here");
        lines.push(`${userIdOf(id)}: ${from} → ${to}`);
    }
    for (const key of LEVELS) {
        const from = levelIn(before, key);
        const to = given[key] === undefined ? undefined : level(given[key]);
        if (to !== undefined) content[key] = to;
        if (from !== to) lines.push(`${key}: ${from ?? "default"} → ${to ?? "default"}`);
    }
    for (const group of ["events", "notifications"]) {
        const next = given[group] === undefined ? undefined : given[group];
        if (next !== undefined && !isObject(next)) return bad("Bad permissions");
        if (next) content[group] = next;
        for (const key of new Set([...Object.keys((before[group] as object) ?? {}), ...Object.keys(next ?? {})])) {
            const from = levelIn(before[group], key);
            const to = next && Object.prototype.hasOwnProperty.call(next, key) ? level(next[key]) : undefined;
            if (from !== to) lines.push(`${quoted(key)}: ${from ?? "default"} → ${to ?? "default"}`);
        }
    }
    if (lines.length > MAX_CHANGES) return refuse("That's too many changes at once");
    return { content, lines };
}

const OPEN_EVENTS = [
    "m.room.message",
    "m.sticker",
    "org.matrix.msc3401.call",
    CALL_MEMBER_TYPE,
    "org.matrix.msc3815.member.world",
];

/** What a new world is made of: never encrypted, and nothing but a world. */
export function newWorld(value: unknown): {
    name: string;
    topic?: string;
    alias?: string;
    isPublic: boolean;
    initialState: { type: string; state_key: string; content: Content }[];
    powerLevels?: Content;
} {
    const given = limited(value, "World", 60 * 1024);
    const initialState: { type: string; state_key: string; content: Content }[] = [];
    for (const event of Array.isArray(given.initial_state) ? given.initial_state.slice(0, 20) : []) {
        if (!isObject(event) || !isObject(event.content)) return bad("Bad world");
        const type = text(event.type, "state type");
        if (stateRule(type, "") !== "edit") return refuse("A world can't be made with that");
        initialState.push({ type, state_key: "", content: event.content });
    }
    if (!initialState.some(({ type }) => type === WORLD_TYPE)) return refuse("That isn't a world");
    let powerLevels: Content | undefined;
    if (given.power_levels !== undefined) {
        // What a new world is like, not who is who in it: nobody else starts with more than others do.
        const levels = limited(given.power_levels, "Permissions", 8 * 1024);
        powerLevels = {};
        for (const key of LEVELS) if (levels[key] !== undefined) powerLevels[key] = level(levels[key]);
        for (const key of ["ban", "kick", "redact", "state_default"]) {
            if (powerLevels[key] !== undefined && (powerLevels[key] as number) < 50) refuse("That world isn't safe");
        }
        if (isObject(levels.events)) {
            // What everyone may do in a world by default: talk and be in its call, not change it.
            for (const [type, value] of Object.entries(levels.events)) {
                if (level(value) < 50 && !OPEN_EVENTS.includes(type)) refuse("That world isn't safe");
            }
            powerLevels.events = Object.fromEntries(Object.entries(levels.events).map(([k, v]) => [k, level(v)]));
        }
    }
    const alias = optionalText(given.alias, "address", 200);
    if (alias && !/^[A-Za-z0-9._=\-/]+$/.test(alias)) return bad("Bad address");
    return {
        name: text(given.name, "name", 255),
        topic: optionalText(given.topic, "topic", 4096),
        alias,
        isPublic: given.is_public === true,
        initialState,
        powerLevels,
    };
}

// ---- Calls ----

const RTC_APPLICATION = "software.haven.world";

/** This device's membership key in an instance of a world's LiveKit call. */
export function callMemberKey(userId: string, deviceId: string, instance: unknown): string {
    return `_${userId}_${deviceId}_${RTC_APPLICATION}${instanceOf(instance)}`;
}

/** The room name LiveKit knows an instance by. */
export function liveKitRoomName(roomId: string, instance: unknown): string {
    const id = instanceOf(instance);
    return id === "main" ? roomId : `${roomId}|${id}`;
}

export function callMemberContent(value: unknown, deviceId: string): Content {
    const given = limited(value, "Call membership", 16 * 1024);
    if (!Object.keys(given).length) return given;
    if (given.application !== RTC_APPLICATION || given.device_id !== deviceId) return refuse("Bad call membership");
    return given;
}

/** A LiveKit service's address: https, with no sign-in, query or fragment. */
export function liveKitServiceOf(value: unknown): string | undefined {
    if (typeof value !== "string" || value.length > 512) return undefined;
    try {
        const { protocol, origin, pathname, username, password, search, hash } = new URL(value);
        if (protocol !== "https:" || username || password || search || hash) return undefined;
        return (origin + pathname).replace(/\/+$/, "");
    } catch {
        return undefined;
    }
}

/**
 * Whether an address is out on the internet, by its name: never something on the user's own network.
 * A name can still lead there, but what answers there would need a certificate for that name.
 */
export function isPublicHost(address: string): boolean {
    const hostname = new URL(address).hostname.replace(/\.+$/, "");
    if (!hostname.includes(".") || /^[\d.]+$/.test(hostname) || hostname.includes(":")) return false;
    // Names for any address, the user's own network's included.
    if (/(^|\.)(nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me|vcap\.me|traefik\.me)$/i.test(hostname)) return false;
    return !/(^|\.)(localhost|localdomain|local|internal|intranet|lan|home|corp|private|test|invalid|onion|home\.arpa)$/i.test(
        hostname,
    );
}

/** Who in a call says it's on this service, by the call's own state. */
export function saysLiveKitService(content: unknown, address: string): boolean {
    if (!isObject(content)) return false;
    const transports = [content.foci_preferred, content.rtc_transports].filter(Array.isArray).flat() as unknown[];
    return transports.some(
        (t) => isObject(t) && t.type === "livekit" && liveKitServiceOf(t.livekit_service_url) === address,
    );
}

// ---- What servers send ----

/** A reply's body, up to `max` bytes: no more than that is taken in. `count` is told of each part. */
export async function readLimited(
    response: Response,
    max: number,
    count?: (bytes: number) => void,
): Promise<ArrayBuffer> {
    const tooBig = (): never => refuse("That file is too big");
    const reader = response.body?.getReader();
    if (!reader) return new ArrayBuffer(0);
    const parts: Uint8Array[] = [];
    let length = 0;
    try {
        if (Number(response.headers.get("Content-Length")) > max) tooBig();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > max) tooBig();
            count?.(value.byteLength);
            parts.push(value);
        }
    } catch (e) {
        void reader.cancel().catch(() => undefined);
        throw e;
    }
    const all = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
        all.set(part, at);
        at += part.byteLength;
    }
    return all.buffer;
}

// ---- Who may connect ----

/** The origin an app's frame has to be on: https, or this computer's own for development. */
export function relayOrigin(url: unknown, ownOrigin = window.location.origin): string | undefined {
    if (typeof url !== "string") return undefined;
    try {
        const { protocol, origin, hostname } = new URL(url);
        // A frame on Haven's own site could reach all of Haven.
        if (origin === ownOrigin) return undefined;
        if (protocol === "https:") return origin;
        return protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1") ? origin : undefined;
    } catch {
        return undefined;
    }
}

/** At most `perMinute` of each action, refilled steadily. */
export class RateLimit {
    private readonly buckets = new Map<string, { left: number; at: number }>();

    public constructor(private readonly now: () => number = Date.now) {}

    public take(action: string, perMinute: number): void {
        const now = this.now();
        const bucket = this.buckets.get(action) ?? { left: perMinute, at: now };
        bucket.left = Math.min(perMinute, bucket.left + ((now - bucket.at) / 60_000) * perMinute);
        bucket.at = now;
        this.buckets.set(action, bucket);
        if (bucket.left < 1) throw new RelayError("M_LIMIT_EXCEEDED", "Too many requests", 429);
        bucket.left -= 1;
    }
}
