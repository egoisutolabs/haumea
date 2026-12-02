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

    it.effect(
        "names each secret that is not set with the setting that uses it, and how to store it",
        () =>
            Effect.gen(function* () {
                const result = yield* decode(base, { LITELLM_URL: "u" });

                expect(JSON.stringify(result)).toContain(
                    "These secrets are not set, or are empty: LITELLM_API_KEY (for `models.apiKey`), TEAMS_PASSWORD (for `sources.ops.settings.appPassword`). Store each with `haumea secret set NAME`, or set it in the environment."
                );

                const one = yield* decode(base, {
                    LITELLM_URL: "u",
                    LITELLM_API_KEY: "k",
                });

                expect(JSON.stringify(one)).toContain(
                    "The secret TEAMS_PASSWORD (for `sources.ops.settings.appPassword`) is not set, or is empty. Store it with `haumea secret set TEAMS_PASSWORD`, or set it in the environment."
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

    it("leaves out a setting whose optional reference is not set, and fills one that is", () => {
        const resolved = resolveEnv(
            {
                env: {
                    CRM: "env?:CRM",
                    TOKEN: "env?:TOKEN",
                    STORE: "env:STORE",
                },
                args: ["serve", "env?:FLAG"],
            },
            { TOKEN: "t1", STORE: "/data", CRM: " " }
        );

        expect(resolved.missing).toEqual([]);

        expect(resolved.value).toEqual({
            env: { TOKEN: "t1", STORE: "/data" },
            args: ["serve"],
        });
    });

    it.effect(
        "still refuses a config whose needed secret is an optional reference that is not set",
        () =>
            Effect.gen(function* () {
                // The key is not an empty text: it is not there, and the shape of the config says that it must be.
                const result = yield* decodeConfig(
                    JSON.stringify({
                        models: {
                            url: "https://llm.test",
                            apiKey: "env?:KEY",
                            worker: "w",
                            assessor: "a",
                        },
                    }),
                    {}
                ).pipe(Effect.result);

                expect(JSON.stringify(result)).toContain("apiKey");
                expect(JSON.stringify(result)).toContain("Failure");
            })
    );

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
