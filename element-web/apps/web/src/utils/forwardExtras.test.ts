/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { describe, it, expect } from "vitest";

import { forwardExtraKeys, withoutKeys } from "./forwardExtras";

describe("forwardExtraKeys", () => {
    it("finds what's neither the body nor the file", () => {
        expect(
            forwardExtraKeys("m.room.message", {
                "msgtype": "m.video",
                "body": "b",
                "url": "mxc://a/b",
                "info": {},
                "filename": "v.mp4",
                "m.mentions": {},
                "org.matrix.msc4501.social.relates_to": {},
                "com.example.bridge": 1,
            }),
        ).toEqual(["org.matrix.msc4501.social.relates_to", "com.example.bridge"]);
    });

    it("leaves other kinds of event whole", () => {
        expect(forwardExtraKeys("m.sticker", { "body": "s", "url": "mxc://a/b", "com.example": 1 })).toEqual([]);
        expect(forwardExtraKeys("m.room.message", { msgtype: "m.location", body: "l", geo_uri: "geo:0,0" })).toEqual(
            [],
        );
    });
});

describe("withoutKeys", () => {
    it("drops the keys", () => {
        expect(withoutKeys({ body: "b", x: 1 }, ["x"])).toEqual({ body: "b" });
    });
});
