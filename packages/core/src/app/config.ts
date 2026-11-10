// The configuration of haumea: one file, decoded strictly, with secrets as `env:NAME` references.
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { Context, Data, Effect, Layer, Schema } from "effect";
import type { PolicyConfig } from "../core/policy/config.ts";
import { SCHEDULE_SOURCE } from "../core/schedules.ts";
import { resolveEnv } from "./config-env.ts";
import { configPath, located, withSecrets } from "./home.ts";
import { HaumeaConfigSchema, type HaumeaConfigValue } from "./config-schema.ts";
import { scheduleProblems } from "./schedule-config.ts";

export { agentsOf, assessmentOf } from "./config-defaults.ts";

export { resolveEnv, type ResolvedEnv } from "./config-env.ts";

export {
    AssessmentSettings,
    HaumeaConfigSchema,
    SourceEntry,
    type HaumeaConfigValue,
} from "./config-schema.ts";

/** The configuration could not be read, or it is not valid. The message names the problem. */
export class ConfigFileError extends Data.TaggedError("ConfigFileError")<{
    readonly message: string;
}> {}

const SOURCE_ID = /^[a-z][a-z0-9-]{0,31}$/;

/**
 * What is wrong with `policy` for this config, in words for a person, or nothing. The file's Policy is checked with
 * it at start, and so is each Policy a person saves from the dashboard.
 */
export const policyProblem = (
    config: Pick<typeof HaumeaConfigSchema.Type, "sources" | "schedules">,
    policy: PolicyConfig,
    builtIn: ReadonlyArray<string> = []
): string | undefined => {
    // The `schedule` Source is haumea's own: the Policy may name it when the config has schedules.
    const unknown = Object.keys(policy.sources).filter(
        (id) =>
            config.sources[id] === undefined &&
            !(id === SCHEDULE_SOURCE && (config.schedules ?? []).length > 0)
    );

    if (unknown.length > 0)
        return `The Policy names Sources that are not configured: ${unknown.join(", ")}`;

    return scheduleProblems({
        sourceIds: [...Object.keys(config.sources), ...builtIn],
        policy,
        schedules: config.schedules ?? [],
    });
};

/** Decode and check a configuration: strict keys, valid Source ids, and a Policy that names only configured Sources. */
export const decodeConfig = (
    text: string,
    env: Readonly<Record<string, string | undefined>>,
    /** Sources that a harness runs itself, not from the config, such as the terminal of `pnpm ask`. */
    builtIn: ReadonlyArray<string> = []
) =>
    Effect.gen(function* () {
        const raw = yield* Schema.decodeEffect(
            Schema.fromJsonString(Schema.Json)
        )(text).pipe(
            Effect.mapError(
                (error) =>
                    new ConfigFileError({
                        message: `Not valid JSON: ${String(error)}`,
                    })
            )
        );

        const resolved = resolveEnv(raw, env);

        if (resolved.missing.length > 0) {
            return yield* new ConfigFileError({
                message: `Environment variables are not set, or are empty: ${Array.from(new Set(resolved.missing)).join(", ")}. Store each with \`haumea secret set NAME\`, or set it in the environment.`,
            });
        }

        const config = yield* Schema.decodeUnknownEffect(HaumeaConfigSchema, {
            onExcessProperty: "error",
        })(resolved.value).pipe(
            Effect.mapError(
                (error) => new ConfigFileError({ message: String(error) })
            )
        );

        const badIds = Object.keys(config.sources).filter(
            (id) => !SOURCE_ID.test(id)
        );

        if (badIds.length > 0) {
            return yield* new ConfigFileError({
                message: `Source ids must match ${SOURCE_ID.source}: ${badIds.join(", ")}`,
            });
        }

        if (config.sources[SCHEDULE_SOURCE] !== undefined) {
            return yield* new ConfigFileError({
                message: `The Source id "${SCHEDULE_SOURCE}" is haumea's own, for schedules; use another id`,
            });
        }

        const problem = policyProblem(config, config.policy, builtIn);

        if (problem !== undefined)
            return yield* new ConfigFileError({ message: problem });

        return config;
    });

/** The configuration, loaded once at start. */
export class HaumeaConfig extends Context.Service<
    HaumeaConfig,
    HaumeaConfigValue
>()("haumea/Config") {
    /**
     * Read the config file (`configPath`), with the secrets file next to it under the environment, and make its
     * paths absolute.
     */
    static readonly layer = Layer.effect(
        HaumeaConfig,
        Effect.suspend(() => readConfig(process.env, process.cwd()))
    );
}

/** Read and check the config file of this environment. `builtIn` names Sources a harness runs itself. */
export const readConfig = (
    env: Readonly<Record<string, string | undefined>>,
    cwd: string,
    builtIn: ReadonlyArray<string> = []
) =>
    Effect.gen(function* () {
        const path = configPath(env, cwd);

        const text = yield* Effect.try({
            try: () => readFileSync(path, "utf8"),
            catch: () =>
                new ConfigFileError({
                    message: `No config at ${path}. Make one with \`haumea init\`, or name one with HAUMEA_CONFIG.`,
                }),
        });

        const config = yield* decodeConfig(
            text,
            withSecrets(env, dirname(path)),
            builtIn
        );

        return located(config, path);
    });
