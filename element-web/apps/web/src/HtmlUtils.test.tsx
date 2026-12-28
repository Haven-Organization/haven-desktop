/*
Copyright 2024 New Vector Ltd.
Copyright 2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import React, { type ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "test-utils-rtl";
import parse from "html-react-parser";
import { getMockClientWithEventEmitter } from "test-utils";

import { bodyToHtml, bodyToNode, formatEmojis, getEmojiRegex, sanitizedHtmlNode, topicToHtml } from "./HtmlUtils";
import SettingsStore from "./settings/SettingsStore";
import { SettingLevel } from "./settings/SettingLevel";
import SdkConfig from "./SdkConfig";
import { getKatex, loadKatex } from "./utils/katex";

describe("topicToHtml", () => {
    function getContent() {
        return screen.getByRole("contentinfo").children[0].innerHTML;
    }

    it("converts plain text topic to HTML", () => {
        render(<div role="contentinfo">{topicToHtml("pizza", undefined, null, false)}</div>);
        expect(getContent()).toEqual("pizza");
    });

    it("converts plain text topic with emoji to HTML", () => {
        render(<div role="contentinfo">{topicToHtml("pizza 🍕", undefined, null, false)}</div>);
        expect(getContent()).toEqual('pizza <span class="mx_Emoji" title=":pizza:">🍕</span>');
    });

    it("converts literal HTML topic to HTML", async () => {
        render(<div role="contentinfo">{topicToHtml("<b>pizza</b>", undefined, null, false)}</div>);
        expect(getContent()).toEqual("&lt;b&gt;pizza&lt;/b&gt;");
    });

    it("converts true HTML topic to HTML", async () => {
        render(<div role="contentinfo">{topicToHtml("**pizza**", "<b>pizza</b>", null, false)}</div>);
        expect(getContent()).toEqual("<b>pizza</b>");
    });

    it("converts true HTML topic with emoji to HTML", async () => {
        render(<div role="contentinfo">{topicToHtml("**pizza** 🍕", "<b>pizza</b> 🍕", null, false)}</div>);
        expect(getContent()).toEqual('<b>pizza</b> <span class="mx_Emoji" title=":pizza:">🍕</span>');
    });

    // Haven
    it("keeps custom emoji in an HTML topic", () => {
        getMockClientWithEventEmitter({
            mxcUrlToHttp: (mxc: string) => mxc.replace("mxc://", "https://hs.example/_matrix/media/download/"),
        });
        render(
            <div role="contentinfo">
                {topicToHtml(
                    ":fox:",
                    '<p><img data-mx-emoticon src="mxc://example.org/fox" alt=":fox:" title=":fox:" height="32"></p>',
                    null,
                    false,
                )}
            </div>,
        );
        const img = screen.getByRole("contentinfo").querySelector("img")!;
        expect(img.hasAttribute("data-mx-emoticon")).toBe(true);
        expect(img.getAttribute("src")).toContain("example.org/fox");
        expect(img.getAttribute("alt")).toBe(":fox:");
    });

    it("shows other images in an HTML topic as their alt text", () => {
        render(
            <div role="contentinfo">
                {topicToHtml("x", 'hi <img src="mxc://example.org/pic" alt="a picture">', null, false)}
            </div>,
        );
        expect(getContent()).toEqual("hi <span>a picture</span>");
    });
});

describe("bodyToHtml", () => {
    it("should apply highlights to HTML messages", () => {
        const html = bodyToHtml(
            {
                body: "test **foo** bar",
                msgtype: "m.text",
                formatted_body: "test <b>foo</b> bar",
                format: "org.matrix.custom.html",
            },
            ["test"],
        );

        expect(html).toMatchInlineSnapshot(`"<span class="mx_EventTile_searchHighlight">test</span> <b>foo</b> bar"`);
    });

    it("should apply highlights to plaintext messages", () => {
        const html = bodyToHtml(
            {
                body: "test foo bar",
                msgtype: "m.text",
            },
            ["test"],
        );

        expect(html).toMatchInlineSnapshot(`"<span class="mx_EventTile_searchHighlight">test</span> foo bar"`);
    });

    it("preserves source links when rendering composer quotes", () => {
        const html = bodyToHtml(
            {
                body: "Example",
                msgtype: "m.text",
                formatted_body: '<a href="https://example.org" target="_self">Example</a>',
                format: "org.matrix.custom.html",
            },
            [],
            { forComposerQuote: true },
        );

        expect(html).toBe('<a href="https://example.org" target="_self">Example</a>');
    });

    it("should not respect HTML tags in plaintext message highlighting", () => {
        const html = bodyToHtml(
            {
                body: "test foo <b>bar",
                msgtype: "m.text",
            },
            ["test"],
        );

        expect(html).toMatchInlineSnapshot(`"<span class="mx_EventTile_searchHighlight">test</span> foo &lt;b&gt;bar"`);
    });

    it("should linkify and hightlight parts of links in plaintext message highlighting", () => {
        getMockClientWithEventEmitter({});

        const html = bodyToHtml(
            {
                body: "foo http://link.example/test/path bar",
                msgtype: "m.text",
            },
            ["test"],
            {
                linkify: true,
            },
        );

        expect(html).toMatchInlineSnapshot(
            `"foo <a href="http://link.example/test/path" target="_blank" rel="noreferrer noopener" data-linkified="true">http://link.example/<span class="mx_EventTile_searchHighlight">test</span>/path</a> bar"`,
        );
    });

    it("should hightlight parts of links in HTML message highlighting", () => {
        const html = bodyToHtml(
            {
                body: "foo http://link.example/test/path bar",
                msgtype: "m.text",
                formatted_body: 'foo <a href="http://link.example/test/path">http://link.example/test/path</a> bar',
                format: "org.matrix.custom.html",
            },
            ["test"],
            {
                linkify: true,
            },
        );

        expect(html).toMatchInlineSnapshot(
            `"foo <a href="http://link.example/test/path" target="_blank" rel="noreferrer noopener">http://link.example/<span class="mx_EventTile_searchHighlight">test</span>/path</a> bar"`,
        );
    });

    it("should ignore data-linkified in incoming links but should be applied to linkified links", () => {
        getMockClientWithEventEmitter({});
        const html = bodyToHtml(
            {
                body: "foo http://link.example/test/path bar",
                msgtype: "m.text",
                formatted_body:
                    'foo <a data-linkfied="true" href="http://link.example/test/path">http://link.example/test/path</a> bar with https://example.org',
                format: "org.matrix.custom.html",
            },
            [],
            {
                linkify: true,
            },
        );

        expect(html).toMatchInlineSnapshot(
            `"foo <a href="http://link.example/test/path" target="_blank" rel="noreferrer noopener">http://link.example/test/path</a> bar with <a href="https://example.org" target="_blank" rel="noreferrer noopener" data-linkified="true">https://example.org</a>"`,
        );
    });

    it("does not mistake characters in text presentation mode for emoji", () => {
        const { asFragment } = render(
            <span className="mx_EventTile_body translate" dir="auto">
                {parse(bodyToHtml({ body: "↔ ❗︎", msgtype: "m.text" }, [], {}))}
            </span>,
        );

        expect(asFragment()).toMatchSnapshot();
    });

    describe("feature_latex_maths", () => {
        beforeEach(async () => {
            await SettingsStore.setValue("feature_latex_maths", null, SettingLevel.DEVICE, true);
        });

        afterEach(() => {
            SettingsStore.reset();
            SdkConfig.reset();
        });

        // Runs first, as once KaTeX is loaded it stays loaded for the rest of this file
        it("should leave maths as the sender's fallback until KaTeX has loaded", () => {
            expect(getKatex()).toBeUndefined();
            const html = bodyToHtml(
                {
                    body: "hello \\xi world",
                    msgtype: "m.text",
                    formatted_body: 'hello <span data-mx-maths="\\xi"><code>\\xi</code></span> world',
                    format: "org.matrix.custom.html",
                },
                [],
            );
            expect(html).toBe('hello <span data-mx-maths="\\xi"><code>\\xi</code></span> world');
        });

        it("should render inline katex", async () => {
            await loadKatex();
            const html = bodyToHtml(
                {
                    body: "hello \\xi world",
                    msgtype: "m.text",
                    formatted_body: 'hello <span data-mx-maths="\\xi"><code>\\xi</code></span> world',
                    format: "org.matrix.custom.html",
                },
                [],
            );
            expect(html).toMatchSnapshot();
        });

        it("should render block katex", async () => {
            await loadKatex();
            const html = bodyToHtml(
                {
                    body: "hello \\xi world",
                    msgtype: "m.text",
                    formatted_body: '<p>hello</p><div data-mx-maths="\\xi"><code>\\xi</code></div><p>world</p>',
                    format: "org.matrix.custom.html",
                },
                [],
            );
            expect(html).toMatchSnapshot();
        });

        it("should not mangle code blocks", () => {
            const html = bodyToHtml(
                {
                    body: "hello \\xi world",
                    msgtype: "m.text",
                    formatted_body: "<p>hello</p><pre><code>$\\xi$</code></pre><p>world</p>",
                    format: "org.matrix.custom.html",
                },
                [],
            );
            expect(html).toMatchSnapshot();
        });

        it("should not mangle divs", () => {
            const html = bodyToHtml(
                {
                    body: "hello world",
                    msgtype: "m.text",
                    formatted_body: "<p>hello</p><div>world</div>",
                    format: "org.matrix.custom.html",
                },
                [],
            );
            expect(html).toMatchSnapshot();
        });
    });
});

describe("formatEmojis", () => {
    it.each([
        ["🏴󠁧󠁢󠁥󠁮󠁧󠁿", [["🏴󠁧󠁢󠁥󠁮󠁧󠁿", "flag-england"]]],
        ["🏴󠁧󠁢󠁳󠁣󠁴󠁿", [["🏴󠁧󠁢󠁳󠁣󠁴󠁿", "flag-scotland"]]],
        ["🏴󠁧󠁢󠁷󠁬󠁳󠁿", [["🏴󠁧󠁢󠁷󠁬󠁳󠁿", "flag-wales"]]],
    ])("%s emoji", (emoji, expectations) => {
        const res = formatEmojis(emoji, false);
        expect(res).toHaveLength(expectations.length);
        for (let i = 0; i < res.length; i++) {
            const [emoji, title] = expectations[i];
            expect(res[i].props.children).toEqual(emoji);
            expect(res[i].props.title).toEqual(`:${title}:`);
        }
    });

    it("stops wrapping individual emoji past the substitution cap and drops the rest of the message", () => {
        // 600 flag emoji in a row - past the 500 cap. The remaining 100 are dropped entirely (not
        // just left unwrapped) - see the cap's own comment in HtmlUtils.tsx for why: a real 53KB
        // message of repeated flag emoji still froze the app for minutes even after wrapping alone
        // was capped, because the raw remainder still had to be shaped/laid out by the browser
        // itself once inserted into the DOM.
        const message = "🇪🇸".repeat(600);
        const res = formatEmojis(message, false);

        const spans = res.filter((el) => typeof el !== "string");
        const plainText = res.filter((el) => typeof el === "string").join("");

        expect(spans).toHaveLength(500);
        expect(plainText).toEqual("…");
    });
});

describe("getEmojiRegex", () => {
    it("builds the regex once and reuses it", () => {
        expect(getEmojiRegex()).toBe(getEmojiRegex());
    });

    it.each([
        ["😀", true],
        ["🇬🇧", true],
        ["a", false],
        // Text presentation selector: not an emoji
        ["☺\uFE0E", false],
    ])("matches %s: %s", (text, expected) => {
        expect(getEmojiRegex().test(text)).toBe(expected);
    });
});

describe("bodyToNode", () => {
    it("skips the big-emoji check (rather than hang) for a very long mostly-emoji message", () => {
        // Regression test for a real freeze: BIGEMOJI_REGEX (^(alternation)+$) exhibits catastrophic
        // backtracking against a long run of emoji that doesn't match all the way to the end (see
        // BIGEMOJI_REGEX_MAX_LENGTH's own comment in HtmlUtils.tsx) - a real 53KB message of
        // thousands of repeated flag emoji froze the whole app for several minutes with no recovery
        // before this guard existed. This test would hang (and eventually fail on Jest's own test
        // timeout) if the guard were removed or the threshold raised back above this message's
        // length - the trailing "X" is deliberate, so the string never actually matches as
        // all-emoji, same shape as the real pathological post.
        const flagSpam = "\u{1F1EA}\u{1F1F8}".repeat(3000) + "X";
        const { className } = bodyToNode({ body: flagSpam, msgtype: "m.text" }, [], { stripReplyFallback: true });

        expect(className).not.toContain("mx_EventTile_bigEmoji");
    });

    it("generates big emoji for emoji made of multiple characters", () => {
        const { className, emojiBodyElements } = bodyToNode(
            {
                body: "👨‍👩‍👧‍👦 ↔️ 🇮🇸",
                msgtype: "m.text",
            },
            [],
            {
                stripReplyFallback: true,
            },
        );

        const { asFragment } = render(
            <span className={className} dir="auto">
                {emojiBodyElements}
            </span>,
        );

        expect(asFragment()).toMatchSnapshot();
    });

    it("should generate big emoji for an emoji-only reply to a message", () => {
        const { className, formattedBody } = bodyToNode(
            {
                "body": "> <@sender1:server> Test\n\n🥰",
                "format": "org.matrix.custom.html",
                "formatted_body":
                    '<mx-reply><blockquote><a href="https://matrix.to/#/!roomId:server/$eventId">In reply to</a> <a href="https://matrix.to/#/@sender1:server">@sender1:server</a><br>Test</blockquote></mx-reply>🥰',
                "m.relates_to": {
                    "m.in_reply_to": {
                        event_id: "$eventId",
                    },
                },
                "msgtype": "m.text",
            },
            [],
            {
                stripReplyFallback: true,
            },
        );

        const { asFragment } = render(
            <span className={className} dir="auto" dangerouslySetInnerHTML={{ __html: formattedBody! }} />,
        );

        expect(asFragment()).toMatchSnapshot();
    });

    it.each([[true], [false]])(
        "uses the app-specific MXC image transform when mediaIsVisible is %s",
        (mediaIsVisible) => {
            getMockClientWithEventEmitter({ baseUrl: "https://example.org" });
            const { className, formattedBody } = bodyToNode(
                {
                    "body": "![foo](mxc://going/knowwhere) Hello there",
                    "format": "org.matrix.custom.html",
                    "formatted_body": `<img src="mxc://going/knowwhere">foo</img> Hello there`,
                    "m.relates_to": {
                        "m.in_reply_to": {
                            event_id: "$eventId",
                        },
                    },
                    "msgtype": "m.text",
                },
                [],
                {
                    mediaIsVisible,
                },
            );

            const { asFragment, container } = render(
                <span className={className} dir="auto" dangerouslySetInnerHTML={{ __html: formattedBody! }} />,
            );
            expect(asFragment()).toMatchSnapshot();
            // We do not want to download untrusted media.
            expect(container.querySelector("img")?.hasAttribute("src")).toBe(mediaIsVisible);
        },
    );

    describe("Haven: custom emoji", () => {
        const emote = (name: string): string =>
            `<img data-mx-emoticon height="32" src="mxc://example.org/${name}" alt=":${name}:" title=":${name}:" />`;
        const bigEmoji = (formatted_body: string, opts: Parameters<typeof bodyToNode>[2] = {}): boolean =>
            bodyToNode({ body: "x", msgtype: "m.text", format: "org.matrix.custom.html", formatted_body }, [], {
                stripReplyFallback: true,
                ...opts,
            }).className.includes("mx_EventTile_bigEmoji");

        it("makes a message of only custom emoji big", () => {
            expect(bigEmoji(emote("blobcat"))).toBe(true);
            expect(bigEmoji(`${emote("blobcat")} ${emote("neko")}`)).toBe(true);
        });

        it("makes custom emoji mixed with Unicode emoji big", () => {
            expect(bigEmoji(`${emote("blobcat")} 🥰`)).toBe(true);
        });

        it("makes an emoji-only reply big", () => {
            expect(
                bigEmoji(
                    `<mx-reply><blockquote>In reply to <a href="https://matrix.to/#/@alice:example.org">Alice</a></blockquote></mx-reply>${emote("blobcat")}`,
                ),
            ).toBe(true);
        });

        it("leaves a message with text, a link or a regular image alone", () => {
            expect(bigEmoji(`${emote("blobcat")} hello`)).toBe(false);
            expect(bigEmoji(`<a href="https://example.org">${emote("blobcat")}</a>`)).toBe(false);
            expect(bigEmoji(`${emote("blobcat")}<img src="mxc://example.org/photo" />`)).toBe(false);
        });

        it("follows the big emoji setting", () => {
            expect(bigEmoji(emote("blobcat"), { disableBigEmoji: true })).toBe(false);
        });
    });

    afterEach(() => {
        vi.resetAllMocks();
    });
});

describe("sanitizedHtmlNode", () => {
    it("should respect className", () => {
        const sanitized = sanitizedHtmlNode('<a href="https://google.com">Link</a>', "testClass");
        const { asFragment, getByText } = render(sanitized as ReactElement);
        expect(getByText("Link").parentNode).toHaveClass("testClass");
        expect(asFragment()).toMatchSnapshot();
    });
});
