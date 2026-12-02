// The mistakes in the settings of a Source are told in the words of every other config mistake: the setting that
// is not one, the one that is missing, and the value of the wrong type, read against the kind's JSON Schema.
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeConfig } from "../src/app/config.ts";
import {
    settingsMistakes,
    sourceSettingsMistakes,
} from "../src/app/config/settings.ts";
import { unsetSecretsText } from "../src/app/config/explain.ts";
import { defineSource, listensToAll } from "../src/sources/kind.ts";

const Hook = defineSource({
    kind: "hook",
    description: "A test kind.",
    settings: Schema.Struct({
        secret: Schema.String,
        mode: Schema.optionalKey(Schema.Literals(["fast", "safe"])),
        retry: Schema.optionalKey(Schema.Struct({ limit: Schema.Number })),
        tags: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
    make: () => ({ scope: listensToAll, notes: "" }),
});

const mistakes = (settings: Schema.Json) =>
    sourceSettingsMistakes({ ci: { kind: "hook", settings } }, [Hook]);

describe("the settings of a Source against its kind", () => {
    it("has no mistake for settings that fit", () => {
        expect(
            mistakes({ secret: "env:S", mode: "safe", retry: { limit: 2 } })
        ).toEqual([]);
    });

    it("names a setting the kind does not have, with the one the person meant and the ones there are", () => {
        expect(mistakes({ secret: "s", sekret: "x" })).toEqual([
            "`sources.ci.settings.sekret` is not a setting of a hook Source. Did you mean `secret`? Its settings are: secret, mode, retry, tags.",
        ]);
    });

    it("names a missing setting, a wrong type, a value that is none of the choices, and a place inside a list", () => {
        expect(
            mistakes({ mode: "slow", retry: { limit: "3" }, tags: ["a", 5] })
        ).toEqual([
            '`sources.ci.settings.mode` must be one of "fast", "safe", and it is a text.',
            "`sources.ci.settings.retry.limit` must be a number, and it is a text.",
            "`sources.ci.settings.tags[1]` must be a text, and it is the number 5.",
            "`sources.ci.settings.secret` is missing: a hook Source needs it.",
        ]);
    });

    it("never shows the text of a value, and has no line for a kind it does not know", () => {
        expect(mistakes({ secret: ["hunter2"] }).join(" ")).not.toContain(
            "hunter2"
        );
        expect(
            sourceSettingsMistakes(
                { ci: { kind: "other", settings: { x: 1 } } },
                [Hook]
            )
        ).toEqual([]);
        expect(settingsMistakes({}, { any: 1 }, "x", "a thing")).toEqual([]);
    });

    it("puts them into the one list of the config's mistakes when the kinds are given", async () => {
        const text = JSON.stringify({
            modles: {},
            models: { url: "u", apiKey: "k", worker: "w", assessor: "a" },
            sources: { ci: { kind: "hook", settings: { sekret: "x" } } },
            policy: { mode: "off", rules: [], sources: {}, tools: [] },
        });

        const failure = await Effect.runPromise(
            Effect.flip(decodeConfig(text, {}, [], "haumea.json", [Hook]))
        );

        // A needed setting that is misspelt is one mistake: the line of the unknown key says that it is missing.
        expect(failure.message).toContain("haumea.json has 2 mistakes:");
        expect(failure.mistakes).toBe(2);
        expect(failure.message).toContain(
            "`modles` is not a key of the config."
        );
        expect(failure.message).toContain(
            "`sources.ci.settings.sekret` is not a setting of a hook Source. Did you mean `secret`, which is needed and missing?"
        );
        expect(failure.message).not.toContain("is missing:");
    });
});

describe("a secret that has no value", () => {
    it("is named with each setting that uses it", () => {
        expect(
            unsetSecretsText([
                {
                    name: "TOKEN",
                    path: ["mcp", "0", "headers", "Authorization"],
                },
                {
                    name: "TOKEN",
                    path: ["sources", "ci", "settings", "secret"],
                },
            ])
        ).toBe(
            "The secret TOKEN (for `mcp[0].headers.Authorization` and `sources.ci.settings.secret`) is not set, or is empty. Store it with `haumea secret set TOKEN`, or set it in the environment."
        );
    });
});
