// @vitest-environment happy-dom
// Whether the account that sends in a group may post there, and whether another of the user's may.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

const settings = vi.hoisted(() => ({ lab: true }));
vi.mock("../../../../element-web/apps/web/src/settings/SettingsStore", () => ({
    default: {
        getValue: (name: string) => name === "feature_haven_multi_account" && settings.lab,
        watchSetting: () => "",
        unwatchSetting: () => {},
    },
}));

import { anyAccountCan, senderCan } from "./postSender";
import { canPostIn } from "./social-actions";

const PRIMARY = "@primary:example.org";
const OTHER = "@other:example.org";
const THIRD = "@third:example.org";
const ROOM = "!group:example.org";

interface Options {
    users?: Record<string, number>;
    rootPost?: number;
    creator?: string;
    version?: string;
    /** Members whose membership has loaded. */
    loaded?: string[];
    remembered?: string;
}

function setup({
    users = {},
    rootPost = 50,
    creator = "@someone:example.org",
    version = "11",
    loaded = [PRIMARY, OTHER, THIRD],
    remembered,
}: Options): { client: MatrixClient; room: Room } {
    const powerLevels = { users, events: { "software.haven.social.root_post": rootPost } };
    const events: Record<string, unknown> = {
        "m.room.power_levels": { getContent: () => powerLevels },
        "m.room.create": {
            getContent: () => ({ type: "org.matrix.msc4501.social.group", room_version: version }),
            getSender: () => creator,
        },
    };
    const room = {
        roomId: ROOM,
        getMyMembership: () => "join",
        getType: () => "org.matrix.msc4501.social.group",
        getMember: (userId: string) =>
            loaded.includes(userId) ? { membership: "join", powerLevel: users[userId] ?? 0 } : null,
        currentState: {
            getStateEvents: (type: string, key?: string) => (key === undefined ? [] : (events[type] ?? null)),
            maySendEvent: () => true,
        },
    } as unknown as Room;
    const client = {
        getUserId: () => PRIMARY,
        getSafeUserId: () => PRIMARY,
        getRoom: () => room,
        store: { getRoom: () => room },
        getAccountData: () => (remembered ? { getContent: () => ({ [ROOM]: remembered }) } : undefined),
    } as unknown as MatrixClient;
    return { client, room };
}

describe("posting with several accounts", () => {
    beforeEach(() => {
        settings.lab = true;
        localStorage.setItem(
            "haven_accounts",
            JSON.stringify([
                { userId: PRIMARY, dbPrefix: "" },
                { userId: OTHER, dbPrefix: "haven-2", secondaryEnabled: true },
                { userId: THIRD, dbPrefix: "haven-3", secondaryEnabled: true },
            ]),
        );
    });
    afterEach(() => localStorage.clear());

    const check = (options: Options, kind: "post" | "reply" = "post"): { sender: boolean; any: boolean } => {
        const { client, room } = setup(options);
        return { sender: senderCan(client, room, kind), any: anyAccountCan(client, room, kind) };
    };

    it("goes by the primary, without switching to another account that may post", () => {
        expect(check({ users: { [PRIMARY]: 50 } })).toEqual({ sender: true, any: true });
        expect(check({ users: { [THIRD]: 50 } })).toEqual({ sender: false, any: true });
    });

    it("goes by the account chosen for the room", () => {
        expect(check({ users: { [OTHER]: 50 }, remembered: OTHER })).toEqual({ sender: true, any: true });
        expect(check({ users: { [PRIMARY]: 50 }, remembered: OTHER })).toEqual({ sender: false, any: true });
    });

    it("says no account may when none may, or the one that may is off or the lab is", () => {
        const nobody = { sender: false, any: false };
        expect(check({})).toEqual(nobody);
        settings.lab = false;
        expect(check({ users: { [OTHER]: 50 } })).toEqual(nobody);
        settings.lab = true;
        localStorage.setItem("haven_accounts", JSON.stringify([{ userId: OTHER, dbPrefix: "haven-2" }]));
        expect(check({ users: { [OTHER]: 50 } })).toEqual(nobody);
    });

    it("lets the primary reply where it may not post", () => {
        expect(check({ users: { [OTHER]: 50 } }, "reply").sender).toBe(true);
    });
});

describe("canPostIn for an account whose membership hasn't loaded", () => {
    it("goes by the room's power levels", () => {
        expect(canPostIn(setup({ users: { [OTHER]: 50 }, loaded: [] }).room, OTHER)).toBe(true);
        expect(canPostIn(setup({ loaded: [] }).room, OTHER)).toBe(false);
    });

    it("counts a version 12 room's creator as above every level, but not an older room's", () => {
        expect(canPostIn(setup({ creator: OTHER, version: "12", loaded: [] }).room, OTHER)).toBe(true);
        expect(canPostIn(setup({ creator: OTHER, version: "11", loaded: [] }).room, OTHER)).toBe(false);
    });
});
