// Checks editor validation against config decoding and the supported count bounds.
import { readFileSync } from "node:fs";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeConfig } from "../src/app/config.ts";
import { configJsonSchema } from "../src/app/config/json-schema.ts";
import { KINDS } from "../src/sources/catalog.ts";
import { editorValidator } from "./support/editor-schema.ts";
import { HaumeaConfigSchema } from "../src/app/config/schema.ts";

const document = configJsonSchema(KINDS);
const accepts = editorValidator(document);

const runtime = Schema.is(HaumeaConfigSchema);

const base = {
    models: {
        url: "https://llm.test",
        apiKey: "key",
        worker: "w",
        assessor: "a",
    },
    sources: {},
    policy: { mode: "observe", rules: [], sources: {}, tools: [] },
};

const placeholders = new Proxy<Record<string, string>>(
    {},
    {
        get: (_, name) => `<${String(name)}>`,
    }
);

describe("config editor schema", () => {
    it("publishes a titled Draft 2020-12 schema with field help", () => {
        expect(document).toMatchObject({
            $schema: "https://json-schema.org/draft/2020-12/schema",
            title: "Haumea configuration",
            additionalProperties: false,
            properties: {
                assessment: {
                    properties: {
                        retries: {
                            description: expect.stringContaining("Zero"),
                        },
                    },
                },
            },
        });
    });

    for (const file of ["haumea.example.json", "haumea.dev.json"]) {
        it(`accepts ${file} in the editor and at runtime`, async () => {
            const text = readFileSync(
                new URL(`../../../${file}`, import.meta.url),
                "utf8"
            );

            const value = Schema.decodeUnknownSync(
                Schema.fromJsonString(Schema.Json)
            )(text);

            expect(accepts(value)).toBe(true);
            await expect(
                Effect.runPromise(decodeConfig(text, placeholders))
            ).resolves.toHaveProperty("$schema", "./haumea.schema.json");
        });
    }

    it("accepts an optional schema string and refuses a non-string", () => {
        for (const value of [
            base,
            { ...base, $schema: "./haumea.schema.json" },
        ]) {
            expect(accepts(value)).toBe(true);
            expect(runtime(value)).toBe(true);
        }

        expect(accepts({ ...base, $schema: 1 })).toBe(false);
        expect(runtime({ ...base, $schema: 1 })).toBe(false);
    });

    it("refuses misspelled top-level and nested keys in editors and decoding", async () => {
        for (const value of [
            { ...base, agent: {} },
            { ...base, agents: { maxTurn: 1 } },
        ]) {
            expect(accepts(value)).toBe(false);
            await expect(
                Effect.runPromise(decodeConfig(JSON.stringify(value), {}))
            ).rejects.toThrow();
        }
    });

    it("leaves plugin settings open while checking known Source keys", () => {
        expect(
            accepts({
                ...base,
                sources: {
                    ops: {
                        kind: "custom",
                        settings: { nested: { values: [1, null] } },
                    },
                },
            })
        ).toBe(true);
        expect(
            accepts({
                ...base,
                sources: { ops: { kind: "custom", setting: {} } },
            })
        ).toBe(false);
    });

    const counts = [
        ["assessment", "retries", 0, Number.MAX_SAFE_INTEGER],
        ["assessment", "maxTurns", 1, Number.MAX_SAFE_INTEGER],
        ["assessment", "maxMessages", 1, Number.MAX_SAFE_INTEGER],
        ["assessment", "keepMessages", 1, Number.MAX_SAFE_INTEGER],
        ["assessment", "timeoutSeconds", 30, 600],
        ["agents", "maxWorkers", 1, 16],
        ["agents", "maxTurns", 1, Number.MAX_SAFE_INTEGER],
        ["agents", "maxResultChars", 1, Number.MAX_SAFE_INTEGER],
        ["agents", "compactAtTokens", 1, Number.MAX_SAFE_INTEGER],
        ["agents", "keepTokens", 1, Number.MAX_SAFE_INTEGER],
    ] as const;

    for (const [group, field, min, max] of counts) {
        it(`bounds ${group}.${field} to whole counts in both validators`, () => {
            for (const count of [min, max, min - 1, min + 0.5, max + 1]) {
                const value = { ...base, [group]: { [field]: count } };
                const valid = count === min || count === max;

                expect(accepts(value)).toBe(valid);
                expect(runtime(value)).toBe(valid);
            }
        });
    }

    it("takes only a number of days as state.keepDays, in the editor and at runtime", () => {
        const days = (keepDays: Schema.Json) => ({
            ...base,
            state: { path: "state/haumea.db", keepDays },
        });

        for (const value of [1, 30.5])
            expect([value, accepts(days(value)), runtime(days(value))]).toEqual(
                [value, true, true]
            );

        // The texts of numbers that are none are no number of days.
        for (const value of ["Infinity", "NaN", 0, "30"])
            expect([value, accepts(days(value)), runtime(days(value))]).toEqual(
                [value, false, false]
            );
    });
});
