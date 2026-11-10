// Tests of the config: env references, strict keys, Source ids, and a Policy that names only configured Sources.
import { describe, expect, it } from "@effect/vitest";
import { Effect, type Schema } from "effect";
import { readFileSync } from "node:fs";
import { decodeConfig, resolveEnv } from "@haumea/core/app/config.ts";
import { KINDS } from "./support/kinds.ts";
import { loadInstances } from "@haumea/core/sources/registry.ts";

const base = {
    models: {
        url: "env:LITELLM_URL",
        apiKey: "env:LITELLM_API_KEY",
        worker: "w",
        assessor: "a",
    },
    sources: {
        ops: {
            kind: "teams",
            settings: {
                appId: "x",
                appPassword: "env:TEAMS_PASSWORD",
                tenantId: "t",
            },
        },
    },
    policy: {
        mode: "observe",
        rules: [],
        sources: { ops: { allowed: [], bots: [], admission: {} } },
        tools: [],
    },
};

const env = {
    LITELLM_URL: "http://litellm",
    LITELLM_API_KEY: "k",
    TEAMS_PASSWORD: "p",
};

const decode = (value: Schema.Json, vars: Record<string, string> = env) =>
    decodeConfig(JSON.stringify(value), vars).pipe(Effect.result);

describe("config", () => {
    it.effect("decodes a config, and fills env references", () =>
        Effect.gen(function* () {
            const result = yield* decode(base);
            const text = JSON.stringify(result);

            expect(text).toContain('"_tag":"Success"');
            expect(text).toContain("http://litellm");
            expect(text).toContain('"appPassword":"p"');
        })
    );

    it.effect("names the environment variables that are not set", () =>
        Effect.gen(function* () {
            const result = yield* decode(base, { LITELLM_URL: "u" });

            expect(JSON.stringify(result)).toContain(
                "LITELLM_API_KEY, TEAMS_PASSWORD"
            );
        })
    );

    it.effect("refuses a key that the schema does not know", () =>
        Effect.gen(function* () {
            const result = yield* decode({ ...base, extra: true });

            expect(JSON.stringify(result)).toContain("ConfigFileError");
        })
    );

    it.effect(
        "refuses a Policy that names a Source that is not configured",
        () =>
            Effect.gen(function* () {
                const policy = {
                    ...base.policy,
                    sources: {
                        slack: { allowed: [], bots: [], admission: {} },
                    },
                };

                const result = yield* decode({ ...base, policy });

                expect(JSON.stringify(result)).toContain(
                    "not configured: slack"
                );
            })
    );

    it.effect("refuses a Source id that is not a short lowercase name", () =>
        Effect.gen(function* () {
            const result = yield* decode({
                ...base,
                sources: { "Ops Chat": base.sources.ops },
                policy: { ...base.policy, sources: {} },
            });

            expect(JSON.stringify(result)).toContain("Source ids must match");
        })
    );

    it("takes a variable that is set to nothing as not set, so an empty secret never starts haumea", () => {
        const resolved = resolveEnv(
            { secret: "env:EMPTY", blank: "env:BLANK", key: "env:SET" },
            { EMPTY: "", BLANK: "  ", SET: "k" }
        );

        expect(resolved.missing).toEqual(["EMPTY", "BLANK"]);
        expect(resolved.value).toMatchObject({ key: "k" });
    });

    it("resolves env references in arrays and nested objects, and leaves other text", () => {
        const resolved = resolveEnv(
            { a: ["env:X", "plain"], b: { c: "env:Y" }, d: 1, e: null },
            { X: "1", Y: "2" }
        );

        expect(resolved.value).toEqual({
            a: ["1", "plain"],
            b: { c: "2" },
            d: 1,
            e: null,
        });
        expect(resolved.missing).toEqual([]);
    });

    for (const file of [
        "haumea.example.json",
        "haumea.dev.json",
        "haumea.github-test.example.json",
    ]) {
        it.effect(`keeps ${file} valid, with Sources that load`, () =>
            Effect.gen(function* () {
                // Every env reference reads as a placeholder value, so the example needs no real secrets.
                const placeholders = new Proxy<Record<string, string>>(
                    {},
                    { get: (_, name) => `<${String(name)}>` }
                );

                const config = yield* decodeConfig(
                    // The example configs are at the root of the repository.
                    readFileSync(
                        new URL(`../../../${file}`, import.meta.url),
                        "utf8"
                    ),
                    placeholders
                );

                const instances = yield* loadInstances(config.sources, KINDS);

                expect(instances.map((instance) => instance.id)).toEqual(
                    Object.keys(config.sources)
                );
            })
        );
    }
});
