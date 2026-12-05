// @vitest-environment happy-dom
// Haven: finding the custom emoji a right-click landed on, for "Add to Pack".
import { describe, it, expect } from "vitest";
import { MatrixEvent } from "matrix-js-sdk/src/matrix";

import { inlineImageFromTarget, mxcFromMediaUrl } from "./inlineImage";

function event(content: Record<string, unknown>): MatrixEvent {
    return new MatrixEvent({ type: "m.room.message", sender: "@a:example.org", room_id: "!r:example.org", content });
}

function img(src: string, attrs: Record<string, string> = {}): HTMLImageElement {
    const el = document.createElement("img");
    el.setAttribute("src", src);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
}

const EMOJI = '<img data-mx-emoticon src="mxc://example.org/sheep" alt=":sheep:" height="32">';

describe("inlineImage", () => {
    it("reads the mxc URL back from either media endpoint", () => {
        expect(mxcFromMediaUrl("https://hs/_matrix/client/v1/media/download/example.org/sheep")).toBe(
            "mxc://example.org/sheep",
        );
        expect(mxcFromMediaUrl("https://hs/_matrix/media/v3/thumbnail/example.org/sheep?width=32")).toBe(
            "mxc://example.org/sheep",
        );
        expect(mxcFromMediaUrl("https://elsewhere/sheep.png")).toBeNull();
    });

    it("finds a custom emoji in the message's text, with its shortcode", () => {
        const ev = event({ body: ":sheep:", format: "org.matrix.custom.html", formatted_body: EMOJI });
        const target = img("https://hs/_matrix/client/v1/media/download/example.org/sheep", {
            "alt": ":sheep:",
            "data-mx-emoticon": "",
        });
        expect(inlineImageFromTarget(target, ev)).toEqual({
            mxcUrl: "mxc://example.org/sheep",
            body: "sheep",
            shortcode: "sheep",
            usage: ["emoticon"],
        });
    });

    it("ignores images that aren't in the message's text", () => {
        const ev = event({ msgtype: "m.image", body: "pic.png", url: "mxc://example.org/pic" });
        expect(
            inlineImageFromTarget(img("https://hs/_matrix/client/v1/media/download/example.org/pic"), ev),
        ).toBeNull();
        expect(inlineImageFromTarget(img("https://hs/_matrix/media/v3/thumbnail/example.org/avatar"), ev)).toBeNull();
        expect(inlineImageFromTarget(document.createElement("span"), ev)).toBeNull();
    });
});
