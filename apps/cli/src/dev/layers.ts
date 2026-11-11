// The layers of the harness: the app of main.ts with state in memory, and the terminal as its one Source.
import { ConfiguredDestinations } from "@haumea/core/app/destinations.ts";
import { NodeServices } from "@effect/platform-node";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { MemoryJournal } from "@haumea/core/agent/journal.ts";
import { AssessorLive } from "@haumea/core/app/assessment.ts";
import { Services } from "@haumea/core/app/catalog.ts";
import { ChatSchedules } from "@haumea/core/app/chat-schedules.ts";
import {
    ConfiguredLlm,
    ConfiguredScripts,
    ConfiguredSettings,
    ConfiguredToolbox,
} from "@haumea/core/app/layers.ts";
import { Schedules } from "@haumea/core/app/schedules.ts";
import { Approvals, MemoryApprovalLog } from "@haumea/core/core/approvals.ts";
import { MemoryLessons } from "@haumea/core/core/lessons.ts";
import { MemoryEffects } from "@haumea/core/core/effects.ts";
import { Engine } from "@haumea/core/core/engine.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import {
    MemoryReceipts,
    OutboxLive,
    ReplyDelivery,
} from "@haumea/core/core/outbox.ts";
import { Bindings } from "@haumea/core/core/ports.ts";
import { MemoryTimers } from "@haumea/core/core/timers.ts";
import { Activities } from "@haumea/core/executor/activity.ts";
import { AgentExecutor } from "@haumea/core/executor/agent.ts";
import { EngineCalls } from "@haumea/core/executor/engine-calls.ts";
import { PollEffects } from "@haumea/core/executor/polls.ts";
import {
    ExecutionEffects,
    QueuedExecutor,
} from "@haumea/core/executor/queued.ts";
import { ModelUsage } from "@haumea/core/llm-usage.ts";
import { Admitted } from "@haumea/core/sources/inbox.ts";
import { MemoryStore } from "@haumea/core/store/memory.ts";
import { DevConfig, DevPolicy } from "./config.ts";
import { TerminalChannels } from "./terminal.ts";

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
                Layer.provide(MemoryApprovalLog),
                Layer.provideMerge(MemoryTimers)
            )
        )
    )
);

const Tools = ConfiguredToolbox.pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer))
);

// The terminal shows no usage; the model service still counts on a meter.
const Llms = ConfiguredLlm.pipe(Layer.provide(ModelUsage.layer));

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
    Layer.provideMerge(State),
    Layer.provideMerge(DevConfig)
);
