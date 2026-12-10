// Haven: reposts, quote posts and cross-posted replies as clients without MSC4501 see them, the
// same as the bridges' (the expected text below is copied from the bridges' live events' shape).
import { describe, it, expect } from "vitest";

import { addQuoteFallback, addReplyFallback, canRepostInline, ownText, plainRepostContent } from "./postFallback";

const BOB = {
    event_id: "$original:example.org",
    room_id: "!originalroom:example.org",
    sender: "@bob:example.org",
    displayname: "Bob",
    via: ["example.org"],
};
const LINK = "https://matrix.to/#/!originalroom:example.org/$original:example.org?via=example.org";
const BOB_HTML = '<a href="https://matrix.to/#/@bob:example.org">Bob</a>';
const POST_HTML = `<a href="${LINK}">post</a>`;

describe("post fallbacks", () => {
    it("sends a plain repost as a link, the header line and the post", () => {
        const post = { ...BOB, content: { msgtype: "m.text", body: "This is the original post" } };
        expect(plainRepostContent(post, true)).toEqual({
            "msgtype": "m.text",
            "body": LINK,
            "format": "org.matrix.custom.html",
            "formatted_body": `<p>🔁 reposted ${BOB_HTML}'s ${POST_HTML}:</p><blockquote>This is the original post</blockquote>`,
            "org.matrix.msc4501.social.body": "This is the original post",
            "org.matrix.msc4501.social.formatted_body": "This is the original post",
        });
    });

    it("copies a reposted picture, and leaves out a caption that's only its name", () => {
        const post = {
            ...BOB,
            content: {
                msgtype: "m.image",
                body: "cat.jpg",
                url: "mxc://example.org/cat",
                info: { w: 800 },
                sender: "x",
            },
        };
        expect(plainRepostContent(post, true)).toEqual({
            msgtype: "m.image",
            body: LINK,
            url: "mxc://example.org/cat",
            info: { w: 800 },
            filename: "cat.jpg",
            format: "org.matrix.custom.html",
            formatted_body: `<p>🔁 reposted ${BOB_HTML}'s ${POST_HTML}:</p>`,
        });
    });

    it("copies a quote post's own words and media, without its relation", () => {
        const post = {
            ...BOB,
            content: {
                "msgtype": "m.image",
                "body": LINK,
                "url": "mxc://example.org/mom",
                "filename": "mom.jpg",
                "org.matrix.msc4501.social.body": "Day 30",
                "org.matrix.msc4501.social.relates_to": { rel_type: "org.matrix.msc4501.social.repost" },
            },
        };
        expect(canRepostInline(post.content)).toBe(true);
        const copy = plainRepostContent(post, true);
        expect(copy).toMatchObject({
            "msgtype": "m.image",
            "url": "mxc://example.org/mom",
            "filename": "mom.jpg",
            "org.matrix.msc4501.social.body": "Day 30",
        });
        expect(copy["org.matrix.msc4501.social.relates_to"]).toBeUndefined();
    });

    it("keeps a bridged post's link to its original, as the bridges do", () => {
        const links =
            'Other Attachments:<br><a href="https://cdn.example.org/b.jpg">b.jpg</a><br>' +
            '<a href="https://cdn.example.org/c.webp">c.webp</a>';
        const post = {
            ...BOB,
            content: {
                "msgtype": "m.image",
                "body": "Day 30\n\nOther Attachments:\n[b.jpg](https://cdn.example.org/b.jpg)",
                "format": "org.matrix.custom.html",
                "formatted_body": `Day 30<br><br>${links}`,
                "url": "mxc://example.org/mom",
                "external_url": "https://poa.st/objects/1",
                "org.matrix.msc4501.social.body": "Day 30",
                "org.matrix.msc4501.social.formatted_body": "Day 30",
            },
        };
        const copy = plainRepostContent(post, true);
        expect(copy.formatted_body).toBe(
            `<p>🔁 reposted ${BOB_HTML}'s ${POST_HTML}:</p><blockquote>Day 30</blockquote>`,
        );
        expect(copy.body).toBe(LINK);
        expect(copy.external_url).toBe("https://poa.st/objects/1");
        expect(copy["org.matrix.msc4501.social.formatted_body"]).toBe("Day 30");
    });

    it("gives a repost that can't be a copy no words of its own in a social client", () => {
        const post = {
            ...BOB,
            content: {
                "msgtype": "m.text",
                "body": LINK,
                "org.matrix.msc4501.social.body": "",
                "org.matrix.msc4501.social.relates_to": {},
            },
        };
        expect(canRepostInline(post.content)).toBe(false);
        expect(canRepostInline({ "msgtype": "m.text", "body": LINK, "org.matrix.msc4501.social.relates_to": {} })).toBe(
            false,
        );
        expect(canRepostInline({ msgtype: "m.location", body: "here" })).toBe(false);
        expect(plainRepostContent(post, false)).toMatchObject({
            "msgtype": "m.text",
            "body": LINK,
            "org.matrix.msc4501.social.body": "",
            "org.matrix.msc4501.social.formatted_body": "",
        });
    });

    it("puts a quote post's header line and the quoted post after its own words", () => {
        const content: Record<string, unknown> = { msgtype: "m.text", body: "So true", format: "plain" };
        addQuoteFallback(content, {
            ...BOB,
            content: {
                body: "Line one\nLine two",
                format: "org.matrix.custom.html",
                formatted_body: "Line <b>one</b>",
            },
        });
        expect(content).toEqual({
            "msgtype": "m.text",
            "body": `So true\n\n🔁 reposted Bob's post:\n> Line one\n> Line two\n${LINK}`,
            "format": "org.matrix.custom.html",
            "formatted_body": `So true<p>🔁 reposted ${BOB_HTML}'s ${POST_HTML}:</p><blockquote>Line <b>one</b></blockquote>`,
            "org.matrix.msc4501.social.body": "So true",
            "org.matrix.msc4501.social.formatted_body": "So true",
        });
    });

    it("puts a cross-posted reply's header line before its own words and a link after them", () => {
        const content: Record<string, unknown> = {
            msgtype: "m.text",
            body: "Agreed",
            format: "org.matrix.custom.html",
            formatted_body: "<b>Agreed</b>",
        };
        addReplyFallback(content, { ...BOB, content: { body: "The post" } });
        expect(content).toEqual({
            "msgtype": "m.text",
            "body": `⤵️ Reply to Bob's post:\n\nAgreed\n\n${LINK}`,
            "format": "org.matrix.custom.html",
            "formatted_body": `<p>⤵️ Reply to ${BOB_HTML}'s ${POST_HTML}:</p><b>Agreed</b>`,
            "org.matrix.msc4501.social.body": "Agreed",
            "org.matrix.msc4501.social.formatted_body": "<b>Agreed</b>",
        });
    });

    it("names the author by their user ID without a display name, and escapes what it puts in HTML", () => {
        const content: Record<string, unknown> = { msgtype: "m.text", body: "a < b" };
        addReplyFallback(content, { ...BOB, displayname: undefined, via: [] });
        expect(content.body).toBe(
            "⤵️ Reply to @bob:example.org's post:\n\na < b\n\nhttps://matrix.to/#/!originalroom:example.org/$original:example.org",
        );
        expect(content.formatted_body).toContain("a &lt; b");
    });

    it("leaves media without words of its own as it is", () => {
        const content: Record<string, unknown> = { msgtype: "m.image", body: "cat.jpg", filename: "cat.jpg" };
        addQuoteFallback(content, { ...BOB, content: { body: "x" } });
        expect(content).toEqual({ msgtype: "m.image", body: "cat.jpg", filename: "cat.jpg" });
    });

    it("reads a post's own words from social.body first", () => {
        expect(
            ownText({
                "body": "⤵️ Reply to X's post:\n\nhi",
                "format": "org.matrix.custom.html",
                "formatted_body": "<p>header</p>hi",
                "org.matrix.msc4501.social.body": "hi",
            }),
        ).toEqual({ text: "hi", html: "hi" });
    });
});
