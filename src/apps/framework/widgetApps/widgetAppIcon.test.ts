// @vitest-environment happy-dom
/*
 * A widget app's icon: an mxc:// through the user's homeserver; for apps the host bundles, also an
 * https URL or a file served with Haven (so the icon needs no other server).
 */

import { describe, it, expect, vi } from "vitest";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";

vi.mock("../../../../element-web/apps/web/src/customisations/Media", () => ({
    mediaFromMxc: (mxc: string) => ({ getSquareThumbnailHttp: () => `https://hs.example/thumb/${mxc.slice(6)}` }),
}));

import { imageFor } from "./widgetAppRegistry";
import { type WidgetAppEntry } from "./widgetApps";

const client = {} as MatrixClient;
const entry = (avatar: string, bundled = true): WidgetAppEntry =>
    ({
        id: "x",
        content: { type: "m.custom", url: "https://w.example", name: "X", avatar_url: avatar },
        bundled,
    }) as unknown as WidgetAppEntry;

describe("imageFor", () => {
    it("loads a bundled app's icon from a file served with Haven", () => {
        expect(imageFor(client, entry("app-icons/nostr.png"))).toBe(
            new URL("app-icons/nostr.png", window.location.href).toString(),
        );
    });

    it("takes an mxc:// through the homeserver, and an https URL for bundled apps", () => {
        expect(imageFor(client, entry("mxc://example.org/abc"))).toBe("https://hs.example/thumb/example.org/abc");
        expect(imageFor(client, entry("https://icons.example/a.png"))).toBe("https://icons.example/a.png");
    });

    it("refuses other places, and anything but an mxc:// for a user's own apps", () => {
        expect(imageFor(client, entry("javascript:alert(1)"))).toBeUndefined();
        expect(imageFor(client, entry("http://elsewhere.example/a.png"))).toBeUndefined();
        expect(imageFor(client, entry("app-icons/nostr.png", false))).toBeUndefined();
        expect(imageFor(client, entry("https://icons.example/a.png", false))).toBeUndefined();
    });
});
