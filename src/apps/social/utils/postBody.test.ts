/*
 * Social Overlay - postBody tests
 *
 * MSC4501's social.body/social.formatted_body replace the stock fields whenever present, even as
 * an empty string - how a sender keeps a plain boost caption-free in Social while ordinary room
 * timelines still get a "🔁 X reposted Y's post" body.
 */

import { describe, it, expect } from "vitest";

import {
    hasEmptyPostBodyOverrides,
    hasPostBodyOverride,
    hasPostBodyOverrideField,
    resolvePostBody,
    resolvePostBodyString,
} from "./postBody";

const BODY = "org.matrix.msc4501.social.body";
const FORMATTED = "org.matrix.msc4501.social.formatted_body";

/** Shaped like a real bridged plain boost: stock fields describe the repost, overrides are empty. */
const emptyOverrideBoost = {
    msgtype: "m.image",
    body: "https://matrix.to/#/!room:example.org/$post?via=example.org",
    format: "org.matrix.custom.html",
    formatted_body: "<p>🔁 q reposted GaryBussy's post</p><blockquote>the original text</blockquote>",
    [BODY]: "",
    [FORMATTED]: "",
};

describe("resolvePostBody", () => {
    it("uses filled-out overrides in place of the stock fields", () => {
        const resolved: Record<string, any> = resolvePostBody({
            body: "stock",
            formatted_body: "<b>stock</b>",
            [BODY]: "social",
            [FORMATTED]: "<i>social</i>",
        });
        expect(resolved.body).toBe("social");
        expect(resolved.formatted_body).toBe("<i>social</i>");
        expect(resolved.format).toBe("org.matrix.custom.html");
    });

    it("treats empty overrides as overrides too, blanking out the stock fields", () => {
        const resolved = resolvePostBody(emptyOverrideBoost);
        expect(resolved.body).toBe("");
        expect(resolved.formatted_body).toBe("");
    });

    it("drops the stock HTML when only social.body is present", () => {
        const resolved = resolvePostBody({
            body: "🔁 X boosted Y's post:\nhello",
            format: "org.matrix.custom.html",
            formatted_body: "<p>🔁 X boosted Y's post:</p><p>hello</p>",
            [BODY]: "hello",
        });
        expect(resolved.body).toBe("hello");
        expect(resolved.formatted_body).toBeUndefined();
        expect(resolved.format).toBeUndefined();
    });

    it("keeps the stock plain body when only social.formatted_body is present", () => {
        const resolved = resolvePostBody({ body: "stock", [FORMATTED]: "<b>new</b>" });
        expect(resolved.body).toBe("stock");
        expect(resolved.formatted_body).toBe("<b>new</b>");
        expect(resolved.format).toBe("org.matrix.custom.html");
    });

    it("returns the same object when neither override is present", () => {
        const content = { body: "stock" };
        expect(resolvePostBody(content)).toBe(content);
    });
});

describe("resolvePostBodyString", () => {
    it("returns an empty override rather than falling back to the stock body", () => {
        expect(resolvePostBodyString(emptyOverrideBoost)).toBe("");
    });

    it("falls back to the stock body when there's no override", () => {
        expect(resolvePostBodyString({ body: "stock" })).toBe("stock");
    });
});

describe("hasPostBodyOverride / hasPostBodyOverrideField", () => {
    it("an empty override is present but isn't a caption", () => {
        expect(hasPostBodyOverrideField(emptyOverrideBoost)).toBe(true);
        expect(hasPostBodyOverride(emptyOverrideBoost)).toBe(false);
    });

    it("a filled-out override is both", () => {
        expect(hasPostBodyOverrideField({ [BODY]: "caption" })).toBe(true);
        expect(hasPostBodyOverride({ [BODY]: "caption" })).toBe(true);
    });

    it("neither when no override field exists", () => {
        expect(hasPostBodyOverrideField({ body: "stock" })).toBe(false);
        expect(hasPostBodyOverride({ body: "stock" })).toBe(false);
    });
});

describe("hasEmptyPostBodyOverrides", () => {
    it("is only both override fields present and empty", () => {
        expect(hasEmptyPostBodyOverrides({ body: "🔁 X reposted Y's post", [BODY]: "", [FORMATTED]: "" })).toBe(true);
        expect(hasEmptyPostBodyOverrides({ [BODY]: "" })).toBe(false);
        expect(hasEmptyPostBodyOverrides({ [BODY]: "", [FORMATTED]: "<p>hi</p>" })).toBe(false);
        expect(hasEmptyPostBodyOverrides({ body: "" })).toBe(false);
        expect(hasEmptyPostBodyOverrides(undefined)).toBe(false);
    });
});

describe("media-only quotes and cross-posted replies", () => {
    const REL = "org.matrix.msc4501.social.relates_to";
    const quote = (extra: Record<string, unknown> = {}, relation: Record<string, unknown> = {}) => ({
        msgtype: "m.image",
        url: "mxc://example.org/own",
        filename: "own.png",
        body: "\n\n🔁 reposted @a@example.org's post:\n> the original\nhttps://matrix.to/#/!r:example.org/$e",
        format: "org.matrix.custom.html",
        formatted_body: "<p>🔁 reposted <a>a</a>'s post:</p><blockquote>the original</blockquote>",
        [REL]: { rel_type: "org.matrix.msc4501.social.repost", event_id: "$e", room_id: "!r:example.org", ...relation },
        ...extra,
    });

    it("shows no caption for an empty social.body with no social.formatted_body", () => {
        const resolved = resolvePostBody(quote({ [BODY]: "" }));
        expect(resolved.body).toBe("");
        expect(resolved.formatted_body).toBeUndefined();
    });

    it("treats an older one's fallback header as no caption", () => {
        const resolved = resolvePostBody(quote());
        expect(resolved.body).toBe("");
        expect(resolved.formatted_body).toBeUndefined();
        expect(resolvePostBodyString(quote())).toBe("");
        const reply = quote(
            { body: "⤵️ Reply to @a@example.org's post:\n> the original" },
            { rel_type: "org.matrix.msc4501.social.reply" },
        );
        expect(resolvePostBodyString(reply)).toBe("");
    });

    it("keeps a real caption, text posts and content_inline copies as they are", () => {
        expect(resolvePostBodyString(quote({ body: "my own words" }))).toBe("my own words");
        const text = quote({ msgtype: "m.text", url: undefined });
        expect(resolvePostBody(text)).toBe(text);
        const inline = quote({}, { content_inline: true });
        expect(resolvePostBody(inline)).toBe(inline);
    });
});
