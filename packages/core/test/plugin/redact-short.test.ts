// Owns the boundary between named env secrets and ordinary settings strings.
import { expect, it } from "vitest";
import { pluginRedactor } from "../../src/plugins/redact.ts";

it.each(["$x[]", "a.b1", "abc12", "abcdef"])(
    "redacts the complete env value %s of four or more characters",
    (value) => {
        const redact = pluginRedactor([{ name: "TOKEN", value }]);

        expect(redact(`${value}|${value}`)).toBe(
            "[redacted:env:TOKEN]|[redacted:env:TOKEN]"
        );
    }
);

it("ignores an empty env value and an empty text", () => {
    const redact = pluginRedactor([{ name: "EMPTY", value: "" }]);

    expect(redact("eu abc12 abcdef")).toBe("eu abc12 abcdef");
    expect(redact("")).toBe("");
});

it("replaces overlapping env secrets once without changing replacement marks", () => {
    const redact = pluginRedactor([
        { name: "SHORT", value: "abc1" },
        { name: "LONG", value: "abc12" },
    ]);

    expect(redact("abc12 abc1")).toBe(
        "[redacted:env:LONG] [redacted:env:SHORT]"
    );
});

it("leaves a value of one to three characters alone: it is in too many other words to replace", () => {
    const redact = pluginRedactor([{ name: "KEY", value: "x" }]);

    expect(redact("https://example.com/queue")).toBe(
        "https://example.com/queue"
    );
});
