// The composition root of `haumea serve`: build every layer from the config, open the two HTTP listeners, and
// feed the Engine. No Source and no provider is named here: they come from the registry and the plugins.
//
// The start order, bottom to top. Each group is built one time, after every group under it:
//
//   1. Setup      read the config; export spans and logs; load the plugins.
//   2. Platform   the HTTP client and the Node services (files, child processes).
//   3. State      take the lock of the state file and open it. A second haumea on the same home stops here.
//      Ports      check that the two ports can be opened, and open neither yet. A start on a taken port stops
//                 here, before the first write to the state: the Policy stays where it was.
//   4. Plugins    start the plugins' own parts (`start`), for as long as haumea serves.
//   5. Registry   check each Source's settings against its kind (`checked-sources.ts`), then load each Source.
//   6. Stores     the durable records and the queues in memory that every later part shares.
//   7. Delivery   the Source senders, and the Outbox that sends each reply through them.
//   8. Models     the model endpoints, the tool servers, the scripts and the destinations.
//   9. Work       the assessor, the Engine and the agents, and the effects that connect them.
//      Models     ask each role's model one time (`serve/model-start.ts`). One that does not answer is shown as
//                 degraded from the first second; it does not stop the start.
//  10. Listener   open the public port. Not earlier: a port that is open before its routes are served takes a
//                 request and never answers it, so a Source's first event, or a probe, would hang.
//  11. Serving    the Source routes and /health, the Source intakes, the dashboard on its own loopback port,
//                 the background work, and the start banner (`serve/banner.ts`).
//
// A start that fails for a reason a person can repair prints one plain message (`start-failure.ts`).
import { createServer } from "node:http";
import {
    NodeHttpServer,
    NodeRuntime,
    NodeServices,
} from "@effect/platform-node";
import { AdminServer, DashboardFiles } from "@haumea/core/admin/server.ts";
import { LiveTextMemory } from "@haumea/core/agent/live-text.ts";
import { AssessorLive } from "@haumea/core/app/assessment.ts";
import { Services } from "@haumea/core/app/catalog.ts";
import { ChatSchedules } from "@haumea/core/app/chat-schedules.ts";
import { HaumeaConfig, readConfig } from "@haumea/core/app/config.ts";
import { ConfiguredDestinations } from "@haumea/core/app/destinations.ts";
import { configPath, stateFile } from "@haumea/core/app/home.ts";
import { IntakeLive } from "@haumea/core/app/intake.ts";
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
import { runtime } from "@haumea/core/app/runtime.ts";
import { Schedules } from "@haumea/core/app/schedules.ts";
import { ConfiguredTelemetry } from "@haumea/core/app/telemetry.ts";
import { Approvals } from "@haumea/core/core/approvals.ts";
import { Engine } from "@haumea/core/core/engine.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import { OutboxLive, ReplyDelivery } from "@haumea/core/core/outbox.ts";
import { Activities } from "@haumea/core/executor/activity.ts";
import { AgentExecutor } from "@haumea/core/executor/agent.ts";
import { EngineCalls } from "@haumea/core/executor/engine-calls.ts";
import { PollEffects } from "@haumea/core/executor/polls.ts";
import {
    ExecutionEffects,
    QueuedExecutor,
} from "@haumea/core/executor/queued.ts";
import { Health } from "@haumea/core/health-route.ts";
import { ModelUsage } from "@haumea/core/llm/usage.ts";
import { PluginServing } from "@haumea/core/plugins/lifecycle.ts";
import { configuredPlugins } from "@haumea/core/plugins/load.ts";
import { Admitted } from "@haumea/core/sources/inbox.ts";
import {
    SourceRoutes,
    SourceBindings,
    SourceChannels,
    SourceRuns,
    Sources,
} from "@haumea/core/sources/registry.ts";
import { Effect, Layer } from "effect";
import { HttpRouter, FetchHttpClient } from "effect/http";
import { BUNDLED } from "./bundled.ts";
import { Banner, StopLine } from "./serve/banner.ts";
import { CheckedSources } from "./serve/checked-sources.ts";
import { ServeLog } from "./serve/log.ts";
import { ModelStartCheck } from "./serve/model-start.ts";
import { RESERVED } from "./cli/host-commands.ts";
import { dashboardFiles } from "./package.ts";
import { OpenablePorts } from "./ports.ts";
import { startFailure } from "./start-failure.ts";

// 1. Setup. Telemetry is under everything else, so that each part's spans and log lines are exported. The plugins
// are loaded one time: their kinds for the Sources, their tools for the Toolbox, their hooks for the tool guard.
// Under the telemetry is what the terminal shows (`serve/log.ts`) and the line of the stop (`serve/banner.ts`).
const Setup = configuredPlugins(BUNDLED, RESERVED).pipe(
    Layer.provideMerge(ConfiguredTelemetry),
    Layer.provideMerge(HaumeaConfig.layer),
    Layer.provideMerge(ServeLog(process.env))
);

// 2. Platform.
const Platform = Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer);

// 3. State is `ConfiguredState`, with the check of the ports (`OpenablePorts`) after it. 4. Plugins is
// `PluginServing`, 5. Registry is `Sources.layer`: one layer each.

// 6. Stores. Approvals are under the others: the Policy and the settings read them.
const Stores = Layer.mergeAll(
    Admitted.layer,
    HealthBoard.layer,
    ModelUsage.layer,
    // What a model writes in the turn that runs now, for the dashboard's Ask view. Memory only.
    LiveTextMemory,
    Activities.layer,
    SourceBindings,
    ChatSchedules,
    ConfiguredPolicy,
    ConfiguredSettings,
    Schedules.configured
).pipe(Layer.provideMerge(Approvals.layer));

// 7. Delivery. The Outbox stores each message; only the reply effect sends it, through the Source senders.
const Delivery = Layer.mergeAll(OutboxLive, ReplyDelivery.layer).pipe(
    Layer.provideMerge(SourceChannels)
);

// 8. Models. The agents, the assessor and the dashboard's Settings view all read these same tools and scripts.
const Models = Layer.mergeAll(
    ConfiguredLlm,
    ConfiguredScripts,
    Services.configured,
    ConfiguredDestinations
).pipe(Layer.provideMerge(ConfiguredToolbox));

// 9. Work. The Engine queues execution as durable effects, and the execution effects drive the agents. The agents
// call the Engine back only through EngineCalls.
const Work = Layer.mergeAll(
    IntakeLive,
    ExecutionEffects.layer,
    PollEffects.layer
).pipe(
    Layer.provideMerge(
        AgentExecutor.pipe(Layer.provide(EngineCalls.fromEngine))
    ),
    Layer.provideMerge(Engine.layer),
    Layer.provideMerge(QueuedExecutor),
    Layer.provideMerge(AssessorLive)
);

// 10. Listener: the public port of the config, on the address of `http.host`.
const Listener = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;

        const host = config.http?.host;

        // No host is every address of this machine (`ports.ts`, `listensOn`); the banner says which it is.
        const port = config.http?.port ?? 3978;

        return NodeHttpServer.layer(
            () => createServer(),
            host === undefined ? { port } : { port, host }
        );
    })
);

// 11. Serving. The dashboard has its own listener, on the loopback address: it shares no route with the Sources.
const Serving = Layer.mergeAll(
    HttpRouter.serve(Layer.mergeAll(SourceRoutes, Health)),
    SourceRuns,
    AdminServer.pipe(
        Layer.provide(Layer.succeed(DashboardFiles, dashboardFiles()))
    ),
    UnruledToolsWarning,
    Banner,
    // The background work (`runtime`), for as long as the process runs.
    Layer.effectDiscard(runtime).pipe(Layer.provide(ConfiguredRetention))
);

/** Every part of a haumea that serves. Read the list from its end: the last line is built first. */
const App = Serving.pipe(
    Layer.provide(Listener),
    // The models are asked one time before the public port opens: `/ready` is right from its first answer.
    Layer.provideMerge(ModelStartCheck),
    Layer.provideMerge(Work),
    Layer.provideMerge(Models),
    Layer.provideMerge(Delivery),
    Layer.provideMerge(Stores),
    Layer.provideMerge(Sources.layer),
    Layer.provideMerge(CheckedSources),
    Layer.provideMerge(PluginServing),
    Layer.provideMerge(OpenablePorts),
    Layer.provideMerge(ConfiguredState),
    Layer.provideMerge(Platform),
    Layer.provideMerge(Setup)
);

/** What the message of a failed start names: the config file, its two ports and its state file. */
const setupOfThisProcess = Effect.gen(function* () {
    const file = configPath(process.env, process.cwd());

    const config = yield* readConfig(process.env, process.cwd()).pipe(
        Effect.orElseSucceed(() => undefined)
    );

    return {
        file,
        port: config?.http?.port ?? 3978,
        host: config?.http?.host,
        adminPort: config?.http?.adminPort ?? 3979,
        state: config?.state?.path ?? stateFile(file, undefined),
    };
});

/** Serve until the process ends. A failure a person can repair is one plain message and the exit code 1. */
const serve = Layer.launch(App.pipe(Layer.provide(StopLine))).pipe(
    Effect.catchCause((cause) =>
        Effect.gen(function* () {
            const message = startFailure(cause, yield* setupOfThisProcess);

            if (message === undefined) return yield* Effect.failCause(cause);

            console.error(message);

            // The scope of the layers is closed by now: the lock is released and the listeners are shut.
            return yield* Effect.sync(() => process.exit(1));
        })
    )
);

NodeRuntime.runMain(serve);
