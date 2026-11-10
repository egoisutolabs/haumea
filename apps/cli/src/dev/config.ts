// The config and the Policy of the harness: the dev config file, with the person at the terminal on the allowed list.
import { Effect, Layer } from "effect";
import { HaumeaConfig, readConfig } from "@haumea/core/app/config.ts";
import { PolicySource } from "@haumea/core/core/ports.ts";
import { PERSON, SOURCE } from "./terminal.ts";

/** The config of the harness: the same file as `haumea serve` reads. Its Sources do not run here. */
export const DevConfig = Layer.effect(
    HaumeaConfig,
    // A schedule here may post to the terminal.
    Effect.suspend(() => readConfig(process.env, process.cwd(), [SOURCE]))
);

/** The configured Policy, with the person at the terminal on the allowed list of the `terminal` Source. */
export const DevPolicy = Layer.effect(
    PolicySource,
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;
        const policy = config.policy;

        const part = policy.sources[SOURCE] ?? {
            allowed: [],
            bots: [],
            admission: {},
        };

        const allowed = [...part.allowed, { id: PERSON.id, name: PERSON.name }];

        const current = {
            ...policy,
            sources: { ...policy.sources, [SOURCE]: { ...part, allowed } },
        };

        return { current: Effect.succeed(current) };
    })
);
