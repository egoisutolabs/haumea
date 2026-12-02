// Tests which values the doctor's model lines redact: the ones that the config read from `env:` for that model.
import { expect, it } from "vitest";
import { retainEnvReferences } from "@haumea/core/app/config/env.ts";
import type { HaumeaConfigValue } from "@haumea/core/app/config/schema.ts";
import { loadPlugin, run } from "@haumea/core/testing";
import { checkModels } from "../src/cli/doctor.ts";

const config: HaumeaConfigValue = {
    models: {
        url: "https://main.example/v1",
        apiKey: "hidden-key",
        worker: "worker-id",
        assessor: "unused",
    },
    assessment: { model: "plugin:private" },
    sources: {},
    policy: { mode: "observe", tools: [], rules: [], sources: {} },
};

/** A config whose `models.apiKey` came from the reference `env:MODEL_KEY`. */
const keyed = (
    models: Partial<HaumeaConfigValue["models"]>,
    rest: Partial<HaumeaConfigValue> = {}
) => {
    const made = {
        ...config,
        ...rest,
        models: { ...config.models, ...models },
    };

    return retainEnvReferences(made, [
        {
            name: "MODEL_KEY",
            value: made.models.apiKey,
            path: ["models", "apiKey"],
        },
    ]);
};

it("shows redacted origins when env credentials appear in userinfo, hosts or paths", async () => {
    const lines: Array<string> = [];

    // The plugin was handed `key4` and `head4` by the config, and sends both to its endpoint.
    const privatePlugin = await run(
        loadPlugin(
            (h) =>
                h.plugin({
                    models: [
                        {
                            name: "private",
                            model: "answer",
                            apiKey: "key4",
                            headers: { "x-token": "head4" },
                            url: "https://key4.head4.example:8443/key4",
                        },
                    ],
                }),
            { name: "private", secrets: { KEY: "key4", HEAD: "head4" } }
        )
    );

    checkModels(
        keyed({
            url: "https://user:pass@main-key.key4.example/main-key",
            apiKey: "main-key",
        }),
        [privatePlugin],
        {
            good: (text) => void lines.push(text),
            bad: (text) => void lines.push(text),
            note: (text) => void lines.push(text),
        }
    );
    expect(lines).toEqual([
        // `key4` is no secret of the main endpoint: the host handed it to the plugin's endpoint only.
        "model worker: https://[redacted:env:MODEL_KEY].key4.example/[redacted:env:MODEL_KEY], not asked (offline)",
        "model assessor: https://[redacted:env:KEY].[redacted:env:HEAD].example:8443/[redacted:env:KEY], not asked (offline)",
    ]);
});

it("redacts a percent-decoded host and credentials repeated from userinfo", () => {
    const lines: Array<string> = [];
    checkModels(
        keyed(
            {
                url: "https://user:pass4@pass4.%6Bey4.example/secret",
                apiKey: "key4",
            },
            { assessment: { model: "answer" } }
        ),
        [],
        {
            good: (text) => void lines.push(text),
            bad: (text) => void lines.push(text),
            note: (text) => void lines.push(text),
        }
    );
    expect(lines).toEqual(
        ["worker", "assessor"].map(
            (role) =>
                `model ${role}: https://[redacted:env:model.password].[redacted:env:MODEL_KEY].example/secret, not asked (offline)`
        )
    );
});

it("shows a host that holds a plain key word of the config as it is: a plain key is no secret", () => {
    const lines: Array<string> = [];

    checkModels(
        {
            ...config,
            assessment: { model: "answer" },
            models: {
                ...config.models,
                url: "https://local.example/v1",
                apiKey: "local",
            },
        },
        [],
        {
            good: (text) => void lines.push(text),
            bad: (text) => void lines.push(text),
            note: (text) => void lines.push(text),
        }
    );
    expect(lines[0]).toBe(
        "model worker: https://local.example/v1, not asked (offline)"
    );
});
