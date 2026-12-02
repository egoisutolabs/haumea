// The layers of the harness: the app of main.ts with state in memory, the terminal as its one Source, and the
// config and the Policy with the person at the terminal on the allowed list.
import { NodeServices } from "@effect/platform-node";
import { MemoryJournal } from "@haumea/core/agent/journal.ts";
import { AssessorLive } from "@haumea/core/app/assessment.ts";
import { Services } from "@haumea/core/app/catalog.ts";
import { ChatSchedules } from "@haumea/core/app/chat-schedules.ts";
import { HaumeaConfig, readConfig } from "@haumea/core/app/config.ts";
import { ConfiguredDestinations } from "@haumea/core/app/destinations.ts";
import {
    ConfiguredLlm,
    ConfiguredScripts,
    ConfiguredSettings,
    ConfiguredToolbox,
} from "@haumea/core/app/layers.ts";
import { Schedules } from "@haumea/core/app/schedules.ts";
import { Approvals, MemoryApprovalLog } from "@haumea/core/core/approvals.ts";
import { MemoryEffects } from "@haumea/core/core/effects.ts";
import { Engine } from "@haumea/core/core/engine.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import { MemoryLessons } from "@haumea/core/core/lessons.ts";
import {
    MemoryReceipts,
    OutboxLive,
    ReplyDelivery,
} from "@haumea/core/core/outbox.ts";
import { PolicySource, Bindings } from "@haumea/core/core/ports.ts";
import { MemoryTimers } from "@haumea/core/core/timers.ts";
import { Activities } from "@haumea/core/executor/activity.ts";
import { AgentExecutor } from "@haumea/core/executor/agent.ts";
import { EngineCalls } from "@haumea/core/executor/engine-calls.ts";
import { PollEffects } from "@haumea/core/executor/polls.ts";
import {
    ExecutionEffects,
    QueuedExecutor,
} from "@haumea/core/executor/queued.ts";
import { ModelUsage } from "@haumea/core/llm/usage.ts";
import { PluginServing } from "@haumea/core/plugins/lifecycle.ts";
import { configuredPlugins } from "@haumea/core/plugins/load.ts";
import { Admitted } from "@haumea/core/sources/inbox.ts";
import { MemoryStore } from "@haumea/core/store/memory.ts";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { BUNDLED } from "../bundled.ts";
import { RESERVED } from "../cli/host-commands.ts";
import { extraPlugins, OFFLINE, OfflineLlm, offlineEnv } from "./offline.ts";
import { PERSON, SOURCE, TerminalChannels } from "./terminal.ts";

/** The config of the harness: the same file as `haumea serve` reads. Its Sources do not run here. */
const DevConfig = Layer.effect(
    HaumeaConfig,
    // A schedule here may post to the terminal.
    Effect.suspend(() =>
        readConfig(
            // Offline, a model endpoint and key that are not stored yet do not stop the start.
            OFFLINE ? offlineEnv(process.env, process.cwd()) : process.env,
            process.cwd(),
            [SOURCE]
        )
    )
);

/** The configured Policy, with the person at the terminal on the allowed list of the `terminal` Source. */
const DevPolicy = Layer.effect(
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

const State = Layer.mergeAll(
    HealthBoard.layer,
    MemoryJournal,
    MemoryLessons,
    MemoryEffects,
    MemoryReceipts,
    Activities.layer,
    Bindings.none,
    ChatSchedules,
    Admitted.layer
).pipe(
    Layer.provideMerge(
        // The Store is under the schedule book too, which reads who asked for a schedule.
        Layer.mergeAll(
            MemoryStore,
            Approvals.layer.pipe(
                Layer.provideMerge(MemoryApprovalLog),
                Layer.provideMerge(MemoryTimers)
            )
        )
    )
);

const Tools = ConfiguredToolbox.pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer))
);

// The terminal shows no usage; the model service still counts on a meter. Offline, both roles are the rule model.
const Llms = OFFLINE
    ? OfflineLlm
    : ConfiguredLlm.pipe(Layer.provide(ModelUsage.layer));

// As in main.ts: the agent runtime calls the Engine through EngineCalls.
const Agents = AgentExecutor.pipe(
    Layer.provide(EngineCalls.fromEngine),
    Layer.provide(ConfiguredDestinations),
    Layer.provide(ConfiguredScripts),
    Layer.provide(Services.configured),
    Layer.provide(Llms),
    Layer.provideMerge(Tools)
);

const Assessors = AssessorLive.pipe(
    Layer.provide(Llms),
    Layer.provideMerge(Tools)
);

// Messages go through the outbox, as in main.ts; the terminal is its transport.
const Ports = Layer.mergeAll(OutboxLive, ReplyDelivery.layer).pipe(
    Layer.provideMerge(TerminalChannels)
);

/** Everything the harness runs on. */
export const App = Layer.mergeAll(
    ExecutionEffects.layer,
    PollEffects.layer
).pipe(
    Layer.provideMerge(Agents),
    Layer.provideMerge(Engine.layer),
    Layer.provideMerge(QueuedExecutor),
    Layer.provideMerge(Assessors),
    Layer.provideMerge(
        Layer.mergeAll(
            Ports,
            DevPolicy,
            ConfiguredSettings,
            Schedules.configured
        )
    ),
    Layer.provide(PluginServing.pipe(Layer.provide(State))),
    Layer.provideMerge(State),
    // The tools and the hooks of the plugins work here as they do in `haumea serve`. Their Sources do not run.
    // The plugin files of `--plugin` are loaded after the setup's own, for this run only.
    Layer.provide(
        configuredPlugins(BUNDLED, RESERVED, { extraFiles: extraPlugins() })
    ),
    Layer.provideMerge(DevConfig)
);
