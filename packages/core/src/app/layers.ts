// The layers that the config selects: Policy, models, tools, state, and the settings of each part. The stored Policy is
// selected at start, with warnings about its configuration and tool rules. Model selectors are resolved after the
// plugins have loaded.
import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { Effect, Layer, Duration, Predicate } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { outreachToolName } from "../core/models/destination.ts";
import { policyVersion } from "../core/policy/config.ts";
import { PolicyStore, StoredPolicySource } from "../core/policy/store.ts";
import { unruledTools } from "../core/policy/tools.ts";
import { PolicySource } from "../core/ports.ts";
import { Toolbox } from "../tools/mcp.ts";
import { modelEndpoints, ModelEndpointError } from "../llm/endpoints.ts";
import { Llm } from "../llm.ts";
import { Plugins } from "../plugins/load.ts";
import { stateLock } from "../store/state-lock.ts";
import { StoredScripts } from "../executor/stored-scripts.ts";
import { ModelAssessorSettings } from "../assessor/model.ts";
import { AssessmentTimeout } from "../core/engine.ts";
import { toolServerRedactor } from "../plugins/redact/handed.ts";
import { ExecutorSettings } from "../executor/runtime.ts";
import { OrchestratorSettings } from "../orchestrator/orchestrator.ts";
import { sqliteAt } from "../store/sqlite/live.ts";
import { Destinations } from "./destinations.ts";
import { HaumeaConfig, assessmentOf, agentsOf } from "./config.ts";
import { envReferences } from "./config/env.ts";
import type { HaumeaConfigValue } from "./config/schema.ts";
import { DEFAULT_STATE } from "./home.ts";
import { answeringRedactor } from "./model-redactor.ts";
import { KeepDays } from "./retention.ts";

/** A layer that an Effect makes from the config, such as one that reads the loaded plugins too. */
const fromConfigEffect = <A, E, R, E2, R2>(
    make: (
        config: HaumeaConfigValue
    ) => Effect.Effect<Layer.Layer<A, E, R>, E2, R2>
) =>
    Layer.unwrap(
        Effect.gen(function* () {
            return yield* make(yield* HaumeaConfig);
        })
    );

/** A layer that the config selects. */
const fromConfig = <A, E, R>(
    make: (config: HaumeaConfigValue) => Layer.Layer<A, E, R>
) => fromConfigEffect((config) => Effect.succeed(make(config)));

/** The warning at a start whose config file holds a `policy` that is no stored revision: the two ways to end it. */
export const FILE_POLICY_NOT_IN_FORCE =
    "the `policy` of the config file is not the Policy in force: haumea read it at its first start only, and the stored revision holds. To put the file's Policy in force: haumea policy import. To write the Policy in force back to the file: haumea policy export. Either one ends this warning";

/**
 * The Policy every part reads: the newest revision in the durable state. A new state gets the config file's
 * `policy` as revision 1; after that the file's `policy` is not read as the Policy any more.
 */
export const ConfiguredPolicy = StoredPolicySource.pipe(
    Layer.provide(
        Layer.effectDiscard(
            Effect.gen(function* () {
                const config = yield* HaumeaConfig;
                const store = yield* PolicyStore;

                if (yield* store.seed(config.policy))
                    return yield* Effect.logInfo(
                        "the Policy of the config file is stored as revision 1"
                    );

                const current = yield* store.current;
                const file = policyVersion(config.policy);

                // A person who edits the file's `policy` must learn that it is not read any more. A file that
                // holds an earlier revision was not edited: the commands or the dashboard changed the Policy.
                if (
                    !(yield* store.history).some(
                        (stored) => stored.version === file
                    )
                )
                    yield* Effect.logWarning(FILE_POLICY_NOT_IN_FORCE, {
                        revision: current.revision,
                        savedBy: current.by,
                    });
            })
        )
    )
);

/**
 * The warning for the connected tools that no tool rule names: the tools, and the two commands that show and
 * change it.
 */
export const unruledToolsText = (unruled: ReadonlyArray<string>): string =>
    `no tool rule of the Policy names ${unruled.length} connected tool${unruled.length === 1 ? "" : "s"}, so the agent cannot call ${unruled.length === 1 ? "it" : "them"}: ${unruled.join(", ")}. See each tool with its tier: haumea tools. Add a rule: haumea policy tool <pattern> <tier>`;

/**
 * At start, name the connected tools that no tool rule of the Policy names. There is no default tier, so the agent
 * cannot call them until a person adds a rule; without this line that shows only when a call is refused.
 */
export const UnruledToolsWarning = Layer.effectDiscard(
    Effect.gen(function* () {
        const policy = yield* (yield* PolicySource).current;
        const { tools } = yield* Toolbox;

        // A destination is reached by a call of its own name, so it needs a rule as a tool does.
        const unruled = unruledTools(policy, [
            ...tools.map((tool) => tool.name),
            ...(yield* Destinations).map((entry) => outreachToolName(entry.id)),
        ]);

        if (unruled.length > 0)
            yield* Effect.logWarning(unruledToolsText(unruled));
    })
);

/** Build role models, with an injectable HTTP transport for startup tests. */
export const configuredModels = (
    http: Layer.Layer<HttpClient.HttpClient> = FetchHttpClient.layer
) =>
    fromConfigEffect((config) =>
        Effect.gen(function* () {
            const plugins = yield* Plugins;

            const endpoints = yield* Effect.try({
                try: () =>
                    modelEndpoints(
                        {
                            ...config.models,
                            assessor: assessmentOf(config).model,
                        },
                        plugins
                    ),
                catch: (error) =>
                    error instanceof ModelEndpointError
                        ? error
                        : new ModelEndpointError({
                              message:
                                  "The model endpoints could not be resolved.",
                          }),
            });

            // Each model's free text and failures are redacted for the secrets the host handed to that model.
            return Llm.endpoints(
                endpoints,
                http,
                answeringRedactor(config, plugins)
            );
        })
    );

/** The selected endpoints. assessment.model overrides models.assessor. */
export const ConfiguredLlm = configuredModels();

/** The stored scripts of the config's `scripts.path`, or none. */
export const ConfiguredScripts = fromConfig((config) =>
    config.scripts === undefined
        ? StoredScripts.none
        : StoredScripts.fromDirectory(config.scripts.path)
);

/** The tools of the plugins and of the MCP servers of `mcp`, each server with the redactor of its own secrets. */
export const ConfiguredToolbox = fromConfigEffect((config) =>
    Effect.gen(function* () {
        const plugins = yield* Plugins;

        return Toolbox.layer(
            config.mcp ?? [],
            plugins.flatMap((plugin) => plugin.tools),
            (index) => toolServerRedactor(envReferences(config), index)
        );
    })
);

/** The settings of the Executors, the assessors and the Eval deadline. */
export const ConfiguredSettings = fromConfig((config) => {
    const assessment = assessmentOf(config);

    return Layer.mergeAll(
        Layer.succeed(ExecutorSettings, agentsOf(config)),
        Layer.succeed(OrchestratorSettings, {
            prompt: assessment.prompt,
            maxTurns: assessment.maxTurns,
            maxMessages: assessment.maxMessages,
            keepMessages: assessment.keepMessages,
        }),
        Layer.succeed(ModelAssessorSettings, {
            prompt: assessment.prompt,
            retries: assessment.retries,
        }),
        Layer.succeed(
            AssessmentTimeout,
            Duration.seconds(assessment.timeoutSeconds)
        )
    );
});

/** How long the Journal of an ended Ticket is kept (`state.keepDays`). Not set: for ever. */
export const ConfiguredRetention = fromConfig((config) =>
    Layer.succeed(KeepDays, config.state?.keepDays)
);

/**
 * The durable state of a haumea that serves, in the SQLite file of `state.path`. It holds the state's lock for as
 * long as it runs: a second haumea on the same state does not start. A command that only reads or saves a record,
 * such as `haumea policy`, opens the file without the lock.
 */
/**
 * Make the state's directory and its file for the owner alone, when they are not there yet: the state holds the
 * text of every message. SQLite gives the files it keeps beside the state the mode of the state file. A directory
 * or a file that is there keeps its mode: a person may have set it.
 */
const ownerOnly = (path: string): void => {
    if (path === ":memory:") return;

    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });

    try {
        // `wx`: only a file that is not there is made. An empty file is a new database to SQLite.
        closeSync(openSync(path, "wx", 0o600));
    } catch (error) {
        if (!(Predicate.isObject(error) && error["code"] === "EEXIST"))
            throw error;
    }
};

export const ConfiguredState = fromConfigEffect((config) =>
    Effect.gen(function* () {
        const path = config.state?.path ?? DEFAULT_STATE;

        yield* Effect.sync(() => ownerOnly(path));
        yield* stateLock(path);

        return sqliteAt(path);
    })
);
