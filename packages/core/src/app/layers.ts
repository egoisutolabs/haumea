// The layers that the config selects: Policy, models, tools, state, and the settings of each part.
import { outreachToolName } from "../core/models/destination.ts";
import { stateLock } from "../store/state-lock.ts";
import { DEFAULT_STATE } from "./home.ts";
import { Destinations } from "./destinations.ts";
import { StoredScripts } from "../executor/stored-scripts.ts";
import { Duration, Effect, Layer } from "effect";
import { ModelAssessorSettings } from "../assessor/model.ts";
import { AssessmentTimeout } from "../core/engine.ts";
import { policyVersion } from "../core/policy/config.ts";
import { PolicyStore, StoredPolicySource } from "../core/policy/store.ts";
import { unruledTools } from "../core/policy/tools.ts";
import { PolicySource } from "../core/ports.ts";
import { ExecutorSettings } from "../executor/agent.ts";
import { KeepDays } from "./retention.ts";
import { Llm } from "../llm.ts";
import { OrchestratorSettings } from "../orchestrator/orchestrator.ts";
import { sqliteAt } from "../store/sqlite/live.ts";
import { Toolbox } from "../tools/mcp.ts";
import { agentsOf, assessmentOf, HaumeaConfig } from "./config.ts";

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

                // A person who edits the file's `policy` must learn that it is not read any more.
                if (current.version !== policyVersion(config.policy))
                    yield* Effect.logWarning(
                        "the config file's Policy is not the Policy in force: the stored revision holds, and is changed in the dashboard's Settings",
                        { revision: current.revision, savedBy: current.by }
                    );
            })
        )
    )
);

/** The models on LiteLLM. `assessment.model`, when set, replaces `models.assessor`. */
export const ConfiguredLlm = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;

        return Llm.layer({
            url: config.models.url,
            apiKey: config.models.apiKey,
            worker: config.models.worker,
            assessor: assessmentOf(config).model,
        });
    })
);

/** The stored scripts of the config's `scripts.path`, or none. */
export const ConfiguredScripts = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;

        return config.scripts === undefined
            ? StoredScripts.none
            : StoredScripts.fromDirectory(config.scripts.path);
    })
);

/** The MCP servers of `mcp`. */
export const ConfiguredToolbox = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;

        return Toolbox.layer(config.mcp ?? []);
    })
);

/** The settings of the Executors, the assessors and the Eval deadline. */
export const ConfiguredSettings = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;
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
    })
);

/** How long the Journal of an ended Ticket is kept (`state.keepDays`). Not set: for ever. */
export const ConfiguredRetention = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;

        return Layer.succeed(KeepDays, config.state?.keepDays);
    })
);

/**
 * The durable state of a haumea that serves, in the SQLite file of `state.path`. It holds the state's lock for as
 * long as it runs: a second haumea on the same state does not start. A command that only reads or saves a record,
 * such as `haumea policy`, opens the file without the lock.
 */
export const ConfiguredState = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;
        const path = config.state?.path ?? DEFAULT_STATE;

        yield* stateLock(path);

        return sqliteAt(path);
    })
);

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
            yield* Effect.logWarning(
                `no tool rule of the Policy names ${unruled.length} connected tool${unruled.length === 1 ? "" : "s"}, so the agent cannot call ${unruled.length === 1 ? "it" : "them"}: ${unruled.join(", ")}`
            );
    })
);
