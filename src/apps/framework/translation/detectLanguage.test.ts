import { francAll } from "franc";
import { beforeAll, describe, expect, it } from "vitest";

import { detectForeignText, detectLanguage, loadDetector, textForDetection } from "./detectLanguage";

beforeAll(async () => {
    await loadDetector();
});

const english = new Set(["en"]);
const detect = (text: string, readable: ReadonlySet<string> = english): ReturnType<typeof detectLanguage> =>
    detectLanguage(text, readable, francAll);

describe("detectLanguage", () => {
    it.each([
        ["Hola, ¿cómo estás? Vamos a la playa mañana.", "es"],
        ["Ich habe heute keine Zeit, vielleicht morgen.", "de"],
        ["Je pense que c'est une bonne idée, on en parle demain.", "fr"],
        ["Det är en bra idé, vi pratar om det imorgon.", "sv"],
        ["Tämä on hyvä idea, puhutaan siitä huomenna.", "fi"],
        ["Bom dia, tudo bem com você?", "pt"],
        ["Buongiorno, come stai oggi?", "it"],
        ["Это хорошая идея, давай обсудим завтра.", "ru"],
        ["Це гарна ідея, давай обговоримо завтра.", "uk"],
        ["今日はとても暑いですね。", "ja"],
        ["我们明天再说吧", "zh-Hans"],
        ["我們明天再說吧", "zh-Hant"],
        ["안녕하세요, 반갑습니다", "ko"],
        ["Καλημέρα, τι κάνεις;", "el"],
    ])("detects %s as %s, confidently", (text, language) => {
        expect(detect(text)).toEqual({ language, confident: true });
    });

    it("isn't confident about a few words franc could take for anything, such as names", () => {
        expect(detect("momiji inubashiri cute")?.confident ?? false).toBe(false);
    });

    it.each([
        "Billions must appimage",
        "flatpak builds broke again lmao",
        "momiji inubashiri cute wolf girl",
        "average linux user experience moment",
        "i also guessed taj mahal",
        "i love sushi and ramen",
        "im at the eiffel tower lol",
        "posterchan AI's summary.\n\n>streamer Jar",
        "the streamer dropped the jar",
        "Oh shit look at what derek ross did\nDerek Ross\n\nHahaaaa!",
        "Quotation marks get turned into the quadratic formula, and ¡ and ¿ become kaomoji",
        "@sickburnbro @q Fr*nch pizza 😒",
        "Israel vs Palestine debate lolz",
    ])("takes casual English with slang or names (%s) for English", (text) => {
        expect(detect(text)?.language).toBe("en");
    });

    it.each(["nigga q anyfur is joing now"])(
        "isn't confident about short casual English that franc scores just under another language (%s)",
        (text) => {
            expect(detect(text)?.confident ?? false).toBe(false);
        },
    );

    it("leaves out a leading bot command", () => {
        expect(detect("!img momiji inubashiri cute")?.confident ?? false).toBe(false);
        expect(textForDetection("!img cat").trim()).toBe("cat");
        expect(textForDetection("/shrug hello").trim()).toBe("hello");
        expect(textForDetection("!").trim()).toBe("!");
    });

    it("takes two Chinese characters as Chinese, confidently", () => {
        // Could be Japanese too (no kana to tell); the user can change it after translating.
        expect(detect("断罪")).toEqual({ language: "zh-Hans", confident: true });
    });

    it("isn't confident about a language franc can't separate from a neighbor", () => {
        // Norwegian, Danish and Swedish score close together on a short sentence.
        expect(detect("Det er en god idé, vi snakker om det i morgen.")?.confident).toBe(false);
    });

    it("recognizes casual English, which franc on its own takes for French or Scots", () => {
        expect(detect("great idea, let's talk about it tomorrow then")).toEqual({ language: "en", confident: true });
        expect(detect("This is fine")).toEqual({ language: "en", confident: true });
    });

    it("doesn't take Spanish built from words English shares for English", () => {
        // ("no", "me", "a", ...). franc's answer may still be a neighbor such as Galician.
        expect(detect("no me gusta nada esta idea, de verdad")?.language).not.toBe("en");
    });

    it("answers with a language the user reads when franc scores it about as well", () => {
        // franc's top pick here is Swedish, with Norwegian Bokmål close behind.
        const readsNorwegian = new Set(["nb"]);
        expect(detect("Det er en god idé, vi snakker om det i morgen.", readsNorwegian)?.language).toBe("nb");
    });

    it("can't tell text that's too short, or has no words", () => {
        expect(detect("ok")).toBeUndefined();
        expect(detect("lol same")).toBeUndefined();
        expect(detect("👍🎉")).toBeUndefined();
        expect(detect("12:30")).toBeUndefined();
        expect(detect("https://example.com/some/long/path @bob:example.org")).toBeUndefined();
    });

    it("needs franc for text in a shared script, unless its letters settle it", () => {
        // A detector with no answer, standing in for franc not being loaded yet.
        const none = (() => []) as unknown as typeof francAll;
        expect(detectLanguage("Ich habe heute keine Zeit, vielleicht morgen.", english, none)).toBeUndefined();
        expect(detectLanguage("Це гарна ідея, давай обговоримо завтра.", english, none)?.language).toBe("uk");
        expect(detectLanguage("今日はとても暑いですね。", english, none)?.language).toBe("ja");
    });

    it("skips Macedonian, which isn't detected, rather than calling it Bulgarian or Serbian", () => {
        expect(detect("Ова е добра идеја, ќе зборуваме утре.")).toBeUndefined();
    });
});

describe("textForDetection", () => {
    it("leaves out links, code, user IDs and shortcodes", () => {
        const text = textForDetection(
            "Hola https://example.com/x `code here` @alice:example.org :smile: ```\nblock\n``` amigo",
        );
        expect(text).not.toMatch(/example|code|alice|smile|block/);
        expect(text).toMatch(/Hola/);
        expect(text).toMatch(/amigo/);
    });

    it("leaves out fediverse-style @mentions", () => {
        expect(textForDetection("@bob @alice@example.social hola amigo").trim()).toBe("hola amigo");
    });
});

// Haven: a message mostly in a language the user reads, with a line or two in another one.
describe("mention names", () => {
    it("leaves them out, so a name doesn't make an English message look foreign", () => {
        // As mentionsAsNames marks "paeko", a pill's name.
        const text = "\u2068paeko\u2069: you're blue pilled cel";
        expect(textForDetection(text).trim()).toBe(": you're blue pilled cel");
        expect(detect(text)?.language).toBe("en");
        expect(detectForeignText(text, english, francAll)).toBeUndefined();
    });
});

describe("detectForeignText", () => {
    const MIXED =
        "久しぶりですね！👋✨ 我が名はめぐみん！紅魔族随一の魔法の使い手にして、爆裂魔法を操りし者！💥🔥\n\n" +
        "Long time no see! 😆💕 It's been a whole day and I've been *so* bored with no one to show my Explosion " +
        "to. 🧙‍♀️ What have you been up to? Want to come watch today's Explosion? 💥🌋";
    const foreign = (text: string): ReturnType<typeof detectForeignText> => detectForeignText(text, english, francAll);

    it("is the whole message when it's in another language", () => {
        const text = "Ich habe heute keine Zeit, vielleicht morgen.";
        expect(foreign(text)).toEqual({ language: "de", text, partial: false });
    });

    it("is only the sentences in another writing system, in a line that's mainly English", () => {
        expect(
            foreign(
                "Hello!! I hope i could find many new friend here! こんにちは!ここでたくさん友達が見つかるといいなと思っています!",
            ),
        ).toEqual({
            language: "ja",
            text: "こんにちは! ここでたくさん友達が見つかるといいなと思っています!",
            partial: true,
        });
    });

    it("leaves a few words of another writing system in an English sentence alone", () => {
        expect(foreign("I had the best ラーメン yesterday, it was amazing.")).toBeUndefined();
    });

    it("is only the lines in another language when the rest is English", () => {
        expect(foreign(MIXED)).toEqual({
            language: "ja",
            text: "久しぶりですね！👋✨ 我が名はめぐみん！紅魔族随一の魔法の使い手にして、爆裂魔法を操りし者！💥🔥",
            partial: true,
        });
    });

    it("is nothing for English, line by line too", () => {
        expect(foreign("See you tomorrow.\nI don't have time today, sorry.")).toBeUndefined();
        expect(foreign("posterchan AI's summary.\n\n>streamer Jar")).toBeUndefined();
        expect(
            foreign(
                "He....is....laugh\n\npost\n\n🔁 reposted JonnyFever's post\n" +
                    "> Hahahaha. I am laugh whenever I think about it",
            ),
        ).toBeUndefined();
    });

    it("is nothing when the other lines are in a language the user also reads", () => {
        expect(detectForeignText(MIXED, new Set(["en", "ja"]), francAll)).toBeUndefined();
    });
});
