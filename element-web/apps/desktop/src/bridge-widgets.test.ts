/*
 * Haven: tests for bridge-widgets.ts.
 */

import path from "node:path";
import { describe, expect, it } from "vitest";

import { bridgeWidgetFile } from "./bridge-widgets.js";

const webapp = path.join(path.sep, "app", "webapp");
const file = (...parts: string[]): string => path.join(webapp, "bridge-widgets", ...parts);

describe("bridgeWidgetFile", () => {
    it("serves a widget's own files", () => {
        expect(bridgeWidgetFile("haven-widget://bluesky/index.html?user=%40a%3Ab", webapp)).toBe(
            file("bluesky", "index.html"),
        );
        expect(bridgeWidgetFile("haven-widget://nostr/page/loader.js", webapp)).toBe(
            file("nostr", "page", "loader.js"),
        );
        expect(bridgeWidgetFile("haven-widget://fediverse/", webapp)).toBe(file("fediverse", "index.html"));
    });

    it("serves nothing outside the widget's folder", () => {
        // The URL's own dot segments are resolved within it.
        expect(bridgeWidgetFile("haven-widget://bluesky/%2e%2e/nostr/index.html", webapp)).toBe(
            file("bluesky", "nostr", "index.html"),
        );
        expect(bridgeWidgetFile("haven-widget://bluesky/..%2f..%2findex.html", webapp)).toBeUndefined();
        expect(bridgeWidgetFile("haven-widget://bluesky/%2e%2e%2f%2e%2e%2fconfig.json", webapp)).toBeUndefined();
    });

    it("serves nothing for other hosts or schemes", () => {
        expect(bridgeWidgetFile("haven-widget://Blue.sky/index.html", webapp)).toBeUndefined();
        expect(bridgeWidgetFile("haven-widget://a-b/index.html", webapp)).toBeUndefined();
        expect(bridgeWidgetFile("vector://vector/webapp/index.html", webapp)).toBeUndefined();
        expect(bridgeWidgetFile("not a url", webapp)).toBeUndefined();
    });
});
