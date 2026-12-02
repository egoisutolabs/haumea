// The two ports of the config are whole numbers a listener can open: a value that is not one is a config mistake
// in plain words, and the editor's schema refuses it too.
import { Effect, type Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeConfig } from "../src/app/config.ts";
import { configJsonSchema } from "../src/app/config/json-schema.ts";
import { editorValidator } from "./support/editor-schema.ts";

const config = (http: Schema.Json) => ({
    http,
    models: { url: "u", apiKey: "k", worker: "w", assessor: "a" },
    sources: {},
    policy: { mode: "off", rules: [], sources: {}, tools: [] },
});

const decoded = (http: Schema.Json) =>
    Effect.runPromise(
        Effect.result(
            decodeConfig(JSON.stringify(config(http)), {}, [], "haumea.json")
        )
    );

const mistake = async (http: Schema.Json) => {
    const result = await decoded(http);

    return result._tag === "Failure" ? result.failure.message : "accepted";
};

describe("http.port and http.adminPort", () => {
    it("takes a port a listener can open, and zero for no dashboard", async () => {
        for (const http of [
            {},
            { port: 1, adminPort: 0 },
            { port: 65_535, adminPort: 65_535 },
            { port: 3978, adminPort: 3979 },
        ])
            expect(await mistake(http)).toBe("accepted");
    });

    it.each(["Infinity", "-Infinity", "NaN", "3978"])(
        "refuses the text %s, which is not a number",
        async (text) => {
            expect(await mistake({ port: text })).toBe(
                `haumea.json has a mistake: \`http.port\` must be a number, and it is the text "${text}".`
            );
            expect(await mistake({ adminPort: text })).toBe(
                `haumea.json has a mistake: \`http.adminPort\` must be a number, and it is the text "${text}".`
            );
        }
    );

    it("refuses a number that is no port, with the bounds", async () => {
        expect(await mistake({ port: 0 })).toBe(
            "haumea.json has a mistake: `http.port` must be a whole number from 1 to 65535, and it is the number 0."
        );
        expect(await mistake({ port: 70_000, adminPort: 3979.5 })).toBe(
            [
                "haumea.json has 2 mistakes:",
                "  `http.port` must be a whole number from 1 to 65535, and it is the number 70000.",
                "  `http.adminPort` must be a whole number from 1 to 65535, or 0 for no dashboard, and it is the number 3979.5.",
            ].join("\n")
        );
        expect(await mistake({ adminPort: -1 })).toContain(
            "`http.adminPort` must be a whole number from 1 to 65535, or 0 for no dashboard"
        );
    });

    it("says the same in the schema an editor reads", () => {
        const accepts = editorValidator(configJsonSchema([]));

        expect(accepts(config({ port: 3978, adminPort: 0 }))).toBe(true);

        for (const http of [
            { port: "Infinity" },
            { adminPort: "NaN" },
            { port: 0 },
            { port: 65_536 },
            { adminPort: 1.5 },
        ])
            expect(accepts(config(http))).toBe(false);
    });
});
