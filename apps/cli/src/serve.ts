// The composition root: build every layer from the config, serve the Source routes, and feed the Engine.
import { ChatSchedules } from "@haumea/core/app/chat-schedules.ts";
import { createServer } from "node:http";
import {
    NodeHttpServer,
    NodeRuntime,
    NodeServices,
} from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { AdminServer, DashboardFiles } from "@haumea/core/admin/server.ts";
import { AssessorLive } from "@haumea/core/app/assessment.ts";
import { ConfiguredTelemetry } from "@haumea/core/app/telemetry.ts";
import { ConfiguredDestinations } from "@haumea/core/app/destinations.ts";
import { runtime } from "@haumea/core/app/runtime.ts";
import { Schedules } from "@haumea/core/app/schedules.ts";
import { Services } from "@haumea/core/app/catalog.ts";
import { HaumeaConfig } from "@haumea/core/app/config.ts";
import {
    ConfiguredLlm,
    ConfiguredPolicy,
    ConfiguredScripts,
    UnruledToolsWarning,
    ConfiguredSettings,
    ConfiguredState,
    ConfiguredRetention,
    ConfiguredToolbox,
} from "@haumea/core/app/layers.ts";
import { Approvals } from "@haumea/core/core/approvals.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import { Health } from "@haumea/core/health-route.ts";
import { ModelUsage } from "@haumea/core/llm-usage.ts";
import { OutboxLive, ReplyDelivery } from "@haumea/core/core/outbox.ts";
import { Engine } from "@haumea/core/core/engine.ts";
import { AgentExecutor } from "@haumea/core/executor/agent.ts";
import {
    ExecutionEffects,
    QueuedExecutor,
} from "@haumea/core/executor/queued.ts";
import { Activities } from "@haumea/core/executor/activity.ts";
import { EngineCalls } from "@haumea/core/executor/engine-calls.ts";
import { PollEffects } from "@haumea/core/executor/polls.ts";
import { IntakeLive } from "@haumea/core/app/intake.ts";
import { configuredPlugins } from "@haumea/core/plugins/load.ts";
import { BUNDLED } from "./bundled.ts";
import { dashboardFiles } from "./package.ts";
import { Admitted } from "@haumea/core/sources/inbox.ts";
import {
    SourceBindings,
    SourceChannels,
    SourceRoutes,
    SourceRuns,
    Sources,
} from "@haumea/core/sources/registry.ts";

/** The background work (`runtime`), for as long as the process runs. */
const Pumps = Layer.effectDiscard(runtime).pipe(
    Layer.provide(ConfiguredRetention)
);

const Server = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;

        return NodeHttpServer.layer(() => createServer(), {
            port: config.http?.port ?? 3978,
        });
    })
);

// The Source routes come from the registry: no Source is named here.
const Http = HttpRouter.serve(Layer.mergeAll(SourceRoutes, Health));

// Durable state and shared queues are built once and given to every part.
const Shared = Layer.mergeAll(
    Admitted.layer,
    HealthBoard.layer,
    ModelUsage.layer,
    Activities.layer,
    SourceBindings,
    ChatSchedules,
    ConfiguredPolicy,
    ConfiguredSettings,
    Schedules.configured
).pipe(
    Layer.provideMerge(
        Approvals.layer.pipe(Layer.provideMerge(ConfiguredState))
    )
);

// The Source senders, built one time: the outbox stores each message, and the reply effect sends it through them.
const Transport = SourceChannels.pipe(Layer.provide(FetchHttpClient.layer));

// The Outbox stores each message; only the reply effect sends it, through the Source senders (Channels).
const Ports = Layer.mergeAll(OutboxLive, ReplyDelivery.layer).pipe(
    Layer.provideMerge(Transport)
);

const Tools = ConfiguredToolbox.pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer))
);

const Models = Layer.mergeAll(
    ConfiguredLlm,
    Tools,
    ConfiguredScripts,
    Services.configured
);

// The agent runtime calls the Engine through EngineCalls; the Engine reaches it only through durable effects.
const Agents = AgentExecutor.pipe(
    Layer.provide(EngineCalls.fromEngine),
    Layer.provide(ConfiguredDestinations),
    Layer.provide(Models)
);

// The Engine queues execution as effects; the execution effects drive the agent runtime.
const Core = Layer.mergeAll(
    IntakeLive,
    ExecutionEffects.layer,
    PollEffects.layer.pipe(Layer.provide(Tools))
).pipe(
    Layer.provideMerge(Agents),
    Layer.provideMerge(Engine.layer),
    Layer.provideMerge(QueuedExecutor),
    Layer.provideMerge(AssessorLive.pipe(Layer.provide(Models))),
    Layer.provideMerge(Ports)
);

// The port opens only after the Engine, the agents and the tool servers are built. A listener that is open before
// its routes are served accepts a request and never answers it: a Source's first event, or a probe, would hang.
const Listening = Server.pipe(Layer.provide(Core));

// The operator's dashboard has its own listener, on the loopback address: it shares no route with the Sources. Its
// Settings view reads the same tools and scripts as the agents (`Models` is built one time).
const App = Layer.mergeAll(
    Pumps,
    Http,
    SourceRuns,
    UnruledToolsWarning.pipe(
        Layer.provide(Tools),
        Layer.provide(ConfiguredDestinations)
    ),
    AdminServer.pipe(
        Layer.provide(Models),
        Layer.provide(Layer.succeed(DashboardFiles, dashboardFiles()))
    )
).pipe(
    Layer.provide(Core),
    Layer.provide(Listening),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Shared),
    Layer.provide(
        Sources.layer.pipe(Layer.provide(configuredPlugins(BUNDLED)))
    ),
    // Around everything, so that each part's spans and log lines are exported.
    Layer.provide(ConfiguredTelemetry),
    Layer.provide(HaumeaConfig.layer)
);

NodeRuntime.runMain(Layer.launch(App));
