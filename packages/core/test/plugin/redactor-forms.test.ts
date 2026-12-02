// Owns the redactor's own rules: one pass, marks left alone, and the written forms of a secret.
import { expect, it } from "vitest";
import { joinRedactors, pluginRedactor } from "../../src/plugins/redact.ts";

const secrets = [
    { name: "TOKEN", value: "TOKEN" },
    { name: "WORD", value: "redacted" },
    { name: "A", value: "abcdef" },
    { name: "B", value: "cdefgh" },
    { name: "ODD", value: 'p@ss/w"rd+1\\x' },
];

it("leaves a mark unchanged when a secret is a word of the mark", () => {
    const redact = pluginRedactor(secrets);
    const once = redact("the key is TOKEN and the word is redacted");

    expect(once).toBe(
        "the key is [redacted:env:TOKEN] and the word is [redacted:env:WORD]"
    );
    expect(redact(once)).toBe(once);
});

it.each([
    "TOKEN redacted abcdefgh",
    "[redacted:env:TOKEN] TOKEN [redacted:other-TOKEN]",
    'p@ss/w"rd+1\\x and p%40ss%2Fw%22rd%2B1%5Cx',
    "[redacted:env:[redacted:env:TOKEN]",
])("gives the same text when it redacts %j a second time", (text) => {
    const redact = pluginRedactor(secrets);

    expect(redact(redact(text))).toBe(redact(text));
});

it("leaves no part of two secrets that overlap in a text", () => {
    const text = pluginRedactor(secrets)("x abcdefgh y");

    expect(text).toMatch(/^x \[redacted:env:[AB]\] y$/);
});

it("replaces the whole of a longer secret that holds a secret of a joined redactor", () => {
    const redact = joinRedactors([
        pluginRedactor([{ name: "KEY", value: "sk-1234" }]),
        pluginRedactor([{ name: "LONG", value: "xx-sk-1234-yy" }]),
    ]);

    expect(redact("key xx-sk-1234-yy and sk-1234")).toBe(
        "key [redacted:env:LONG] and [redacted:env:KEY]"
    );
});

it("replaces the percent-encoded and the JSON-escaped form of a secret", () => {
    const redact = pluginRedactor(secrets);
    const secret = 'p@ss/w"rd+1\\x';

    for (const written of [
        `https://api.example/?key=${encodeURIComponent(secret)}`,
        new URLSearchParams({ key: secret }).toString(),
        JSON.stringify({ key: secret }),
    ]) {
        expect(redact(written)).toContain("[redacted:env:ODD]");
        expect(redact(written)).not.toContain("rd");
    }
});

it("replaces a secret that the environment holds with white space around it", () => {
    const redact = pluginRedactor([{ name: "KEY", value: "abcd1234\n" }]);

    expect(redact("Bearer abcd1234")).toBe("Bearer [redacted:env:KEY]");
});

it("keeps base64 and changed case of a secret, which it does not cover", () => {
    const redact = pluginRedactor([{ name: "KEY", value: "DeadBeef99" }]);

    expect(redact("deadbeef99 RGVhZEJlZWY5OQ==")).toBe(
        "deadbeef99 RGVhZEJlZWY5OQ=="
    );
});

it("keeps env values of one to three characters and every text without a secret", () => {
    expect(pluginRedactor([{ name: "X", value: "abc" }])("abc")).toBe("abc");
    expect(pluginRedactor()("ordinary error")).toBe("ordinary error");
});
