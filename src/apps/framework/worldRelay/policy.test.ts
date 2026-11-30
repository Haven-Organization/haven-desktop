// @vitest-environment happy-dom
// Haven: what the world relay lets its app see and send.
import { describe, expect, it } from "vitest";

import {
    accountDataTypeOf,
    aliasOrRoomIdOf,
    callMemberContent,
    callMemberKey,
    canSeeState,
    canSeeTimeline,
    chatContent,
    joinRulesContent,
    liveKitRoomName,
    liveKitServiceOf,
    mxcOf,
    isPublicHost,
    newWorld,
    plainCopy,
    policyRuleContent,
    powerLevelChanges,
    quoted,
    RateLimit,
    relayOrigin,
    roomIdOf,
    saysLiveKitService,
    stateRule,
    userIdOf,
    visibleEvent,
    WORLD_TYPE,
} from "./policy";

const inRoom = (id: string): boolean => id === "$here";
const isMember = (id: string): boolean => id === "@friend:example.org";
const chat = (content: unknown): Record<string, unknown> => chatContent(content, inRoom, isMember);

describe("world relay policy", () => {
    it("takes only IDs that can't be parts of other paths", () => {
        expect(roomIdOf("!abc:example.org")).toBe("!abc:example.org");
        for (const id of [
            "abc",
            "!a/../../account",
            "!a?x",
            "!a#b",
            "!a b",
            "!a\\b",
            "!a\u202eb:c",
            "!a\u200b:c",
            "",
            1,
            null,
        ]) {
            expect(() => roomIdOf(id)).toThrow();
        }
        expect(() => aliasOrRoomIdOf("../x")).toThrow();
        expect(mxcOf("mxc://example.org/abc_-1")).toBeTruthy();
        for (const mxc of ["mxc://example.org/../x", "mxc://../config", "https://example.org/a", "mxc://a/b/c"]) {
            expect(() => mxcOf(mxc)).toThrow();
        }
    });

    it("shows only world state and chat", () => {
        expect(canSeeState("world", WORLD_TYPE)).toBe(true);
        for (const type of ["m.room.server_acl", "im.vector.modular.widgets", "m.room.encrypted", "m.space.child"]) {
            expect(canSeeState("world", type)).toBe(false);
        }
        expect(canSeeState("space", "m.space.child")).toBe(true);
        expect(canSeeState("space", WORLD_TYPE)).toBe(false);
        expect(canSeeTimeline("m.room.message")).toBe(true);
        expect(canSeeTimeline("m.room.encrypted")).toBe(false);
    });

    it("hands over only the fields it names", () => {
        const event = visibleEvent({
            type: "m.room.member",
            state_key: "@a:b",
            content: {
                membership: "join",
                displayname: "A",
                third_party_invite: {},
                join_authorised_via_users_server: "x",
            },
            unsigned: { age: 5, prev_content: { secret: 1 } },
        });
        expect(event.content).toEqual({ membership: "join", displayname: "A" });
        expect(event.unsigned).toEqual({ age: 5 });
    });

    it("keeps messages to their named fields, this room and its members", () => {
        expect(chat({ msgtype: "m.text", body: "hi @room", extra: 1 })).toEqual({
            "msgtype": "m.text",
            "body": "hi @room",
            "m.mentions": {},
        });
        expect(
            chat({
                "msgtype": "m.text",
                "body": "hi",
                "m.mentions": { room: true, user_ids: ["@friend:example.org", "@else:example.org"] },
            })["m.mentions"],
        ).toEqual({ user_ids: ["@friend:example.org"] });
        expect(
            chat({
                "msgtype": "m.text",
                "body": "x",
                "m.relates_to": { "m.in_reply_to": { event_id: "$here" } },
            })["m.relates_to"],
        ).toEqual({ "m.in_reply_to": { event_id: "$here" } });
        for (const content of [
            { msgtype: "m.key.verification.request", body: "x" },
            { msgtype: "m.text" },
            { msgtype: "m.image", body: "x", url: "https://example.org/x" },
            {
                "msgtype": "m.text",
                "body": "x",
                "m.relates_to": { rel_type: "m.replace", event_id: "$elsewhere" },
            },
            "text",
        ]) {
            expect(() => chat(content)).toThrow();
        }
    });

    it("has no account data but Buzzar's", () => {
        expect(accountDataTypeOf("software.haven.world.items")).toBeTruthy();
        for (const type of [
            "m.direct",
            "m.secret_storage.default_key",
            "m.cross_signing.master",
            "m.push_rules",
            "m.ignored_user_list",
            "software.haven.app_settings",
            "software.haven.apps.widgets",
        ]) {
            expect(() => accountDataTypeOf(type)).toThrow();
        }
    });

    it("changes only a world's own state", () => {
        expect(stateRule(WORLD_TYPE, "")).toBe("edit");
        expect(stateRule("m.room.power_levels", "")).toBe("ask");
        expect(stateRule("m.policy.rule.user", "rule:@a:b")).toBe("ask");
        for (const [type, key] of [
            ["m.room.member", "@a:b"],
            ["m.room.server_acl", ""],
            ["m.room.encryption", ""],
            ["m.room.tombstone", ""],
            ["m.space.child", "!a:b"],
            ["im.vector.modular.widgets", "x"],
            ["toString", ""],
            [WORLD_TYPE, "other"],
        ]) {
            expect(() => stateRule(type, key)).toThrow();
        }
        expect(joinRulesContent({ join_rule: "public", x: 1 }).content).toEqual({
            join_rule: "public",
        });
        const allow = [{ type: "m.room_membership", room_id: "!a:b", x: 1 }];
        expect(joinRulesContent({ join_rule: "restricted", allow })).toEqual({
            content: { join_rule: "restricted", allow: [{ type: "m.room_membership", room_id: "!a:b" }] },
            allowedRooms: ["!a:b"],
        });
        expect(() => joinRulesContent({ join_rule: "restricted", allow: [{ type: "x" }] })).toThrow();
        expect(() => joinRulesContent({ join_rule: "knock" })).toThrow();
    });

    it("says every change of permissions, and lowers no admin", () => {
        const before = {
            users: { "@me:b": 100, "@admin:b": 100, "@mod:b": 50 },
            events: { x: 50 },
            ban: 50,
            historical: 100,
        };
        const change = (after: object): string[] => powerLevelChanges(before, { ...before, ...after }, "@me:b").lines;
        expect(change({ users: { ...before.users, "@new:b": 50 } })).toEqual(["@new:b: 0 → 50"]);
        expect(change({ events: { x: 0 }, ban: 0 })).toEqual(["ban: 50 → 0", "\u201cx\u201d: 50 → 0"]);
        for (const after of [
            { users: { ...before.users, "@me:b": 0 } },
            { users: { ...before.users, "@admin:b": 0 } },
            // Left out altogether is lowering too.
            { users: { "@me:b": 100 } },
            { users: { ...before.users, "@new:b": "100" } },
            { users: { ...before.users, "@new:b": new Number(100) } },
            { users: { ...before.users, "@new:b\n@mod:b": 100 } },
            { users: { ...before.users, "@n\u202eew:b": 100 } },
            { users_default: 100 },
            { surprise: 1 },
            { historical: 0 },
            {
                users: {
                    ...before.users,
                    ...Object.fromEntries([...Array(13)].map((_, i) => [`@u${i}:b`, 1])),
                },
            },
        ]) {
            expect(() => change(after)).toThrow();
        }
    });

    it("keeps permissions it doesn't know, and leaves text levels alone", () => {
        const before = { users: { "@me:b": 100 }, historical: 100 };
        expect(powerLevelChanges(before, { ...before, ban: 60 }, "@me:b").content.historical).toBe(100);
        const old = { users: { "@me:b": "100" } };
        expect(() => powerLevelChanges(old, { ...old, ban: 60 }, "@me:b")).toThrow();
    });

    it("copies plain data only, so what's checked is what's sent", () => {
        expect(plainCopy({ a: [1, "x", null, { b: true }], c: undefined })).toEqual({
            a: [1, "x", null, { b: true }],
        });
        const sparse: unknown[] = [];
        sparse.length = 4_000_000_000;
        for (const value of [
            new Blob(["{}"]),
            { a: new Blob(["{}"]) },
            { a: new ArrayBuffer(1) },
            { a: new Number(100) },
            { a: new String("x") },
            { a: new Map() },
            { a: new Date() },
            { a: NaN },
            { a: 1n },
            sparse,
            { a: "x".repeat(300_000) },
            JSON.parse('{"__proto__": {"x": 1}}'),
        ]) {
            expect(() => plainCopy(value)).toThrow();
        }
        let deep: unknown = 1;
        for (let i = 0; i < 50; i++) deep = [deep];
        expect(() => plainCopy(deep)).toThrow();
    });

    it("quotes others' text on one short line", () => {
        expect(quoted("a\n\nb\u202ec\u200bd\u2028e")).toBe("\u201ca b c d e\u201d");
        expect(quoted('say "hi"\u201d')).toBe("\u201csay 'hi''\u201d");
        expect(quoted("x".repeat(100))).toBe(`\u201c${"x".repeat(60)}\u2026\u201d`);
        expect(quoted(undefined)).toBe("\u201c\u201d");
        expect(userIdOf("@a.b_c=-+:example.org")).toBeTruthy();
        for (const id of ["@a\n:b", "@\u202ea:b", "@a:b/c", "a:b"]) expect(() => userIdOf(id)).toThrow();
    });

    it("keeps a ban rule under its own key", () => {
        const rule = { entity: "@x:b", recommendation: "m.ban", extra: 1 };
        expect(policyRuleContent(rule, "rule:@x:b")).toEqual({
            entity: "@x:b",
            recommendation: "m.ban",
        });
        expect(policyRuleContent({}, "rule:@x:b")).toEqual({});
        expect(() => policyRuleContent(rule, "rule:@evil:b")).toThrow();
        expect(() => policyRuleContent({ ...rule, recommendation: "x" }, "rule:@x:b")).toThrow();
    });

    it("makes nothing but worlds", () => {
        const scene = { type: WORLD_TYPE, content: { scene_url: "mxc://a/b" } };
        expect(
            newWorld({
                name: "W",
                initial_state: [scene],
                power_levels: { users: { "@x:y": 100 }, ban: 100 },
            }),
        ).toEqual({
            name: "W",
            topic: undefined,
            alias: undefined,
            isPublic: false,
            initialState: [{ ...scene, state_key: "" }],
            powerLevels: { ban: 100 },
        });
        for (const power_levels of [
            { ban: 0 },
            { state_default: 0 },
            { events: { "m.room.power_levels": 0 } },
            { events: { "m.room.join_rules": 0 } },
            { kick: "50" },
        ]) {
            expect(() => newWorld({ name: "W", initial_state: [scene], power_levels })).toThrow();
        }
        expect(() => newWorld({ name: "W" })).toThrow();
        for (const type of ["m.room.encryption", "m.room.join_rules", "m.room.member"]) {
            expect(() => newWorld({ name: "W", initial_state: [scene, { type, content: {} }] })).toThrow();
        }
    });

    it("keeps calls to this device's own membership", () => {
        expect(callMemberKey("@me:b", "DEV", "main")).toBe("_@me:b_DEV_software.haven.worldmain");
        expect(() => callMemberKey("@me:b", "DEV", "x/../y")).toThrow();
        expect(liveKitRoomName("!r:b", "main")).toBe("!r:b");
        expect(liveKitRoomName("!r:b", "two")).toBe("!r:b|two");
        expect(callMemberContent({}, "DEV")).toEqual({});
        expect(() => callMemberContent({ application: "m.call", device_id: "DEV" }, "DEV")).toThrow();
        expect(() => callMemberContent({ application: "software.haven.world", device_id: "X" }, "DEV")).toThrow();
        expect(liveKitServiceOf("https://rtc.example.org/jwt/")).toBe("https://rtc.example.org/jwt");
        const content = {
            foci_preferred: [{ type: "livekit", livekit_service_url: "https://rtc.example.org/" }],
        };
        expect(saysLiveKitService(content, "https://rtc.example.org")).toBe(true);
        expect(saysLiveKitService(content, "https://evil.example")).toBe(false);
        expect(isPublicHost("https://rtc.example.org/x")).toBe(true);
        for (const host of [
            "localhost",
            "router",
            "router.",
            "nas.local",
            "nas.local.",
            "10.0.0.1",
            "[::1]",
            "0x7f.1",
            "x.internal",
            "a.home.arpa",
        ]) {
            expect(isPublicHost(`https://${host}/`)).toBe(false);
        }
        for (const url of ["http://a.org", "https://u@a.org", "https://a.org/?x", "nope"]) {
            expect(liveKitServiceOf(url)).toBeUndefined();
        }
    });

    it("connects only to secure sites, or this computer", () => {
        expect(relayOrigin("https://buzzar.example/?x=$matrix_user_id", "https://haven.example")).toBe(
            "https://buzzar.example",
        );
        expect(relayOrigin("http://localhost:8090/?widget=1")).toBe("http://localhost:8090");
        for (const url of [
            "http://example.org",
            "http://localhost.example.org",
            "data:text/html,x",
            "$url",
            undefined,
        ]) {
            expect(relayOrigin(url)).toBeUndefined();
        }
        expect(relayOrigin("https://haven.example/app", "https://haven.example")).toBeUndefined();
        for (const url of ["https://buzzar.example:99999"]) {
            expect(relayOrigin(url)).toBeUndefined();
        }
    });

    it("limits how often", () => {
        let now = 0;
        const limit = new RateLimit(() => now);
        limit.take("a", 2);
        limit.take("a", 2);
        limit.take("b", 2);
        expect(() => limit.take("a", 2)).toThrow("Too many");
        now = 30_000;
        limit.take("a", 2);
        expect(() => limit.take("a", 2)).toThrow();
    });
});
