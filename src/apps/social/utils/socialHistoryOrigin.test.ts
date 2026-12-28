// @vitest-environment happy-dom
/*
 * Social Overlay - socialHistoryOrigin tests
 *
 * A profile page reopened from its address as an account that isn't in the room only has the
 * room's public summary, which doesn't name the owner - the history entry does (see
 * stampSocialProfileOwner).
 */

import { afterEach, describe, expect, it } from "vitest";

import { getStampedProfileOwner, stampSocialOrigin, stampSocialProfileOwner } from "./socialHistoryOrigin";

describe("stampSocialProfileOwner", () => {
    afterEach(() => history.replaceState(null, "", window.location.href));

    it("names the owner of the room the entry shows", () => {
        stampSocialProfileOwner("!profile:example.org", "@owner:example.org");
        expect(getStampedProfileOwner("!profile:example.org")).toBe("@owner:example.org");
    });

    it("names no one for another room", () => {
        stampSocialProfileOwner("!profile:example.org", "@owner:example.org");
        expect(getStampedProfileOwner("!other:example.org")).toBeUndefined();
    });

    it("keeps the entry's other state", () => {
        stampSocialOrigin("room");
        stampSocialProfileOwner("!profile:example.org", "@owner:example.org");
        expect(history.state).toEqual({
            socialOrigin: "room",
            socialProfileOwner: { roomId: "!profile:example.org", userId: "@owner:example.org" },
        });
    });
});
