// @vitest-environment happy-dom
// Haven: mentions go to the translation site as names, not as Matrix IDs it mistakes for web addresses.
import { describe, expect, it } from "vitest";
import { type Room } from "matrix-js-sdk/src/matrix";

import { mentionsAsNames } from "./mentionNames";

/** `name` as mentionsAsNames sets it apart. */
const marked = (name: string): string => `\u2068${name}\u2069`;

function roomWith(names: Record<string, string>): Room {
    return {
        getMember: (userId: string) => (names[userId] ? { rawDisplayName: names[userId] } : null),
    } as unknown as Room;
}

describe("mentionsAsNames", () => {
    it("uses the mentioned user's display name in the room", () => {
        const room = roomWith({ "@claude:glowers.club": "Claude" });
        expect(mentionsAsNames("@claude:glowers.club　行きましょ", room)).toBe(`${marked("Claude")}　行きましょ`);
    });

    it("uses the localpart when the room doesn't have them, or there's no room", () => {
        expect(mentionsAsNames("@someone:example.org:8448 行きましょ", roomWith({}))).toBe(
            `${marked("someone")} 行きましょ`,
        );
        expect(mentionsAsNames("hi @claude:glowers.club!", undefined)).toBe(`hi ${marked("claude")}!`);
    });

    it("marks the names its mention pills show, as whole words only", () => {
        const html =
            '<a href="https://matrix.to/#/@kelinci:midov.pl">paeko</a>: and ' +
            '<a href="https://matrix.to/#/!room:midov.pl">a room</a> and <a href="https://example.org">paeko too</a>';
        expect(mentionsAsNames("paeko: you're blue pilled cel, paekos", undefined, html)).toBe(
            `${marked("paeko")}: you're blue pilled cel, paekos`,
        );
    });

    it("doesn't mark a pill's name again inside a name already marked", () => {
        const room = roomWith({ "@claude:glowers.club": "Claude" });
        const html = '<a href="https://matrix.to/#/@claude:glowers.club">Claude</a>';
        expect(mentionsAsNames("@claude:glowers.club hi Claude", room, html)).toBe(
            `${marked("Claude")} hi ${marked("Claude")}`,
        );
    });

    it("leaves text without mentions alone", () => {
        expect(mentionsAsNames("email me at a@b.com, it's 10:30", undefined)).toBe("email me at a@b.com, it's 10:30");
    });
});
