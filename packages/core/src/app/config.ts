// The configuration of haumea: one file, decoded strictly, with secrets as `env:NAME` references.
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { Context, Data, Effect, Layer, Schema } from "effect";
import { SCHEDULE_SOURCE } from "../core/schedules.ts";
import {
    configReferences,
    envReferences,
    resolveEnv,
    retainEnvReferences,
} from "./config/env.ts";
import {
    configMistakes,
    jsonMistake,
    mistakesText,
    modelUrlMistake,
    perMistake,
    unsetSecretsText,
} from "./config/explain.ts";
import { referenceMistakes } from "./config/references.ts";
import { configPath, located, withSecrets } from "./home.ts";
import { HaumeaConfigSchema, type HaumeaConfigValue } from "./config/schema.ts";
import { policyProblem } from "./config/policy.ts";
import {
    pluginSettingsMistakes,
    type SettingsOwner,
    sourceSettingsMistakes,
} from "./config/settings.ts";
import type { SourceKind } from "../sources/kind.ts";

/** Defaults for the worker and assessor settings. */
export { agentsOf, assessmentOf } from "./config/defaults.ts";

/** Resolve environment references in configuration values. */
export { resolveEnv, type ResolvedEnv } from "./config/env.ts";

/** The public configuration schemas and decoded value. */
export {
    AssessmentSettings,
    HaumeaConfigSchema,
    SourceEntry,
    type HaumeaConfigValue,
} from "./config/schema.ts";

/** Explain a config mistake to a person, in plain lines. */
export {
    configMistakes,
    jsonMistake,
    mistakesText,
    perMistake,
} from "./config/explain.ts";

/** Check a Policy against configured Sources and schedules. */
export { policyProblem } from "./config/policy.ts";

/**
 * The configuration could not be read, or it is not valid. The message names the problem. `mistakes` counts the
 * mistakes of a config that does not fit, one for each that a person made.
 */
export class ConfigFileError extends Data.TaggedError("ConfigFileError")<{
    readonly message: string;
    readonly mistakes?: number;
}> {}

/** The failure of a config that does not fit: its message, and how many mistakes it lists. */
const mistaken = (file: string, lines: ReadonlyArray<string>) =>
    new ConfigFileError({
        message: mistakesText(file, lines),
        mistakes: perMistake(lines).length,
    });

const SOURCE_ID = /^[a-z][a-z0-9-]{0,31}$/;

const isFields = Schema.is(Schema.Record(Schema.String, Schema.Json));

/**
 * The mistake of a `models.url` that is not the address of an HTTP endpoint, as a config mistake of `file`. The
 * commands that ask the model check it before they start (`haumea serve`, `haumea ask`, `haumea doctor`): any use
 * of such an address fails with the words of the URL parser ("Invalid URL"). `written` is the config as the file
 * has it, so a secret is named and not shown.
 */
export const modelUrlProblem = (
    file: string,
    written: Readonly<Record<string, Schema.Json>> | undefined,
    config: HaumeaConfigValue
): string | undefined => {
    const models = written?.["models"];

    const mistake = modelUrlMistake(
        isFields(models) ? models["url"] : undefined,
        config.models.url
    );

    return mistake === undefined ? undefined : mistakesText(file, [mistake]);
};

/** Decode and check a configuration: strict keys, valid Source ids, and a Policy that names only configured Sources. */
export const decodeConfig = (
    text: string,
    env: Readonly<Record<string, string | undefined>>,
    /** Sources that a harness runs itself, not from the config, such as the terminal of `pnpm ask`. */
    builtIn: ReadonlyArray<string> = [],
    /** How the messages name the config: its path when it is a file. */
    file = "The config",
    /**
     * The Source kinds that are known now. The settings of each Source of such a kind are checked with the rest
     * of the config, and their mistakes are in the same list. A Source of another kind is checked when it loads.
     */
    kinds: ReadonlyArray<SourceKind> = [],
    /**
     * The plugins that are known now, each with the JSON Schema of its settings: the entry of each in
     * `pluginSettings` is checked with the rest of the config, and its mistakes are in the same list.
     */
    plugins: ReadonlyArray<SettingsOwner> = []
) =>
    Effect.gen(function* () {
        const raw = yield* Schema.decodeEffect(
            Schema.fromJsonString(Schema.Json)
        )(text).pipe(
            Effect.mapError(
                () =>
                    new ConfigFileError({
                        message:
                            jsonMistake(text, file) ??
                            `${file} is not valid JSON.`,
                    })
            )
        );

        const resolved = resolveEnv(raw, env);

        // Read from the file as it is written, so that no line shows a secret.
        const written = isFields(raw) ? raw : {};

        const inSettings = [
            ...sourceSettingsMistakes(written["sources"], kinds),
            ...pluginSettingsMistakes(written["pluginSettings"], plugins),
            ...referenceMistakes(written, builtIn),
        ];

        if (resolved.missing.length > 0) {
            return yield* new ConfigFileError({
                message: unsetSecretsText(resolved.unset),
            });
        }

        const config = yield* Schema.decodeUnknownEffect(HaumeaConfigSchema, {
            onExcessProperty: "error",
            errors: "all",
        })(resolved.value).pipe(
            Effect.mapError((error) =>
                mistaken(file, [
                    ...configMistakes(error.issue, raw),
                    ...inSettings,
                ])
            )
        );

        if (inSettings.length > 0) return yield* mistaken(file, inSettings);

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

        return retainEnvReferences(config, configReferences(raw, env));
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
    builtIn: ReadonlyArray<string> = [],
    /** The Source kinds that are known now: the settings of their Sources are checked too (`decodeConfig`). */
    kinds: ReadonlyArray<SourceKind> = [],
    /** The plugins that are known now: the entry of each in `pluginSettings` is checked too (`decodeConfig`). */
    plugins: ReadonlyArray<SettingsOwner> = []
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

        // A secrets file that is there and cannot be read stops the start: its secrets would be "not set".
        const secrets = yield* Effect.try({
            try: () => withSecrets(env, dirname(path)),
            catch: (error) =>
                new ConfigFileError({
                    message:
                        error instanceof Error ? error.message : String(error),
                }),
        });

        const config = yield* decodeConfig(
            text,
            secrets,
            builtIn,
            path,
            kinds,
            plugins
        );

        return retainEnvReferences(
            located(config, path),
            envReferences(config)
        );
    });
