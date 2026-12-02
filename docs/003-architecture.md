<!-- Owns the module map and runtime boundaries. -->

# 003 Architecture

This document maps the concepts of [001 Concepts](001-concepts.md) to modules, services and layers.
It is the map of the code, for a person who changes it. The documents 006 to 010 tell how each part works.

| To know                                                                    | Read                                               |
| -------------------------------------------------------------------------- | -------------------------------------------------- |
| Where a module is, and what it can import                                  | Section 1                                          |
| Which service does what, and the order of the start                        | Section 3                                          |
| The keys of the config file                                                | [011 Setup and plugins](011-setup.md), section 3.7 |
| How a Trigger gets its Decision, and how a message finds its Ticket        | [006 Evals and routing](006-routing.md)            |
| How work survives a crash: effects, Assignments, timers, the outbox, state | [007 Durable execution](007-execution.md)          |
| How an agent works, and what it can ask the host to do                     | [008 Agents at work](008-agents.md)                |
| How haumea connects to other systems                                       | [009 Sources and tool servers](009-sources.md)     |
| What the person who looks after haumea sees and can do                     | [010 The operator's dashboard](010-dashboard.md)   |

## 1 Layers of the code

![Layers of the code: the composition root serve.ts in apps/cli, the adapters and the plugin packages, the agent, the core](images/layers.svg)

haumea is one workspace of packages (pnpm workspaces, with Turborepo for the tasks):

| Package           | Directory         | Contents                                                                                              | Can import                      |
| ----------------- | ----------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------- |
| `@haumea/core`    | `packages/core`   | The runtime: the Engine, the Policy, the agents, the state, the dashboard's API, the plugin contract. | `effect`                        |
| `@haumea/teams`   | `sources/teams`   | The Microsoft Teams Source.                                                                           | `@haumea/core/plugin`, `effect` |
| `@haumea/github`  | `sources/github`  | The GitHub Source.                                                                                    | `@haumea/core/plugin`, `effect` |
| `@haumea/datadog` | `sources/datadog` | The Datadog Source.                                                                                   | `@haumea/core/plugin`, `effect` |
| `@haumea/webhook` | `sources/webhook` | The generic webhook Source.                                                                           | `@haumea/core/plugin`, `effect` |
| `haumea`          | `apps/cli`        | The command (`src/cli`), the composition root (`src/serve.ts`), the terminal (`src/dev`).             | every package                   |
| `haumea-web`      | `apps/web`        | The dashboard's page (React). Its build is copied into the `haumea` package.                          | nothing of the other packages   |

- There is one plugin system. Its code is in `packages/core/src/plugins`; the Source kinds that ship with haumea
  are plugins in `sources/`; examples of plugins are in [`examples/`](../examples/README.md); a person's own
  plugins go in the `plugins/` folder of their home directory.
- A Source is a plugin package. Its default export is a plugin, the same as a plugin file of a person's setup
  ([011 Setup and plugins](011-setup.md), section 4). `apps/cli/src/bundled.ts` lists the ones the command brings.
- A plugin package imports one entry of the runtime, `@haumea/core/plugin`, and nothing else of it
  (`apps/cli/test/boundaries.test.ts` checks this). So the runtime can change without a change of a plugin.
- The runtime names no Source of a provider. Its own catalog has one kind: the conversation of the dashboard.
- In a checkout, a package's `exports` lead to its TypeScript sources, and Node runs them as they are. A release
  runs the built JavaScript in `dist` (`tools/build.mjs`), because Node does not strip types under `node_modules`.

The directories of `packages/core/src`:

| Directory         | Contents                                                                                                                                                                                                                                                          | Can import                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `core`            | The domain: records, Policy, the Engine and its parts (`core/engine/`), ports, Approvals, Timers.                                                                                                                                                                 | `effect`                                                                            |
| `agent`           | The agent loop, the tool shape and the Journal port.                                                                                                                                                                                                              | `core`, `effect`, `effect/ai`                                                       |
| `sources`         | The Source contract (`kind.ts`), the catalog of kinds, the registry, the Inbox, the route helpers, and the `console` kind. Every other kind is a package in `sources/`.                                                                                           | `core`, `app/config`, `effect`                                                      |
| `executor`        | The agent Executor and the tool guard.                                                                                                                                                                                                                            | `core`, `agent`, `tools`, `llm`                                                     |
| `assessor`        | The model assessor.                                                                                                                                                                                                                                               | `core`, `llm`                                                                       |
| `orchestrator`    | The long-lived orchestrator.                                                                                                                                                                                                                                      | `core`, `agent`, `assessor`, `llm`                                                  |
| `tools`           | The Toolbox: the tools of the MCP servers and of the plugins.                                                                                                                                                                                                     | `agent`, `effect/ai`                                                                |
| `store`           | State adapters: memory, and SQLite.                                                                                                                                                                                                                               | `core`, `agent`, `effect/sql`                                                       |
| `admin`           | The operator's dashboard: its loopback listener, its routes and its page ([010 The operator's dashboard](010-dashboard.md)).                                                                                                                                      | `core`, `agent`, `executor/activity`, `sources`, `tools`, `app/config`, `llm/usage` |
| `app`             | Glue: the config and the layers it selects, the runtime (the background work), the schedules, retention and telemetry.                                                                                                                                            | every directory of the package                                                      |
| `llm.ts`, `llm/`  | The language models of the two roles (`client.ts`, `endpoints.ts`), their health and the request at the start (`health.ts`, `probe.ts`), the redaction of a model's text (`redact.ts`), and the count of requests and tokens since the start (`usage.ts`).        | `@effect/ai-openai-compat`                                                          |
| `health-route.ts` | The `/health` route of the public port.                                                                                                                                                                                                                           | `core`                                                                              |
| `plugins`         | The plugins of a setup: the object a plugin gets (`api.ts`), its parts, the loader (`load.ts`), trust (`trust/`), redaction (`redact/`), the simple Source (`source/`), the models (`models/`) and the testing kit (`testing/`) ([014](014-plugin-reference.md)). | `core`, `sources`, `agent`, `executor/tool/gates`, `app/config`                     |

`plugin.ts` and `testing.ts` at the top of `src` are the two entries that code outside the runtime imports:
`@haumea/core/plugin` (what a plugin builds on) and `@haumea/core/testing` (the testing kit).

The directories of `apps/cli/src`:

| Path                                                | Contents                                                                                                                                                                                                                                                                           |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli/main.ts`                                       | The table of the commands, and the dispatch of a plugin's command.                                                                                                                                                                                                                 |
| `cli/<command>.ts`                                  | One file for each command: `init`, `secret`, `mcp`, `source`, `policy`, `plugin`, `tools`, `doctor`, `schema`, `service`, `backup` (with restore), `dev`. A command with several parts has a folder of the same name (`cli/plugin/`, `cli/policy/`, `cli/source/`, `cli/doctor/`). |
| `cli/usage.ts`, `cli/problem.ts`, `cli/terminal.ts` | The help text, the words of a mistake, and the questions at a terminal.                                                                                                                                                                                                            |
| `serve.ts`                                          | The composition root of `haumea serve` (section 3.1).                                                                                                                                                                                                                              |
| `serve/`                                            | The start banner (`banner.ts`), the check of each Source's settings (`checked-sources.ts`), what the terminal shows (`log.ts`), and the request to each model at the start (`model-start.ts`).                                                                                     |
| `dev/`                                              | `haumea ask`: the terminal conversation (`ask.ts`, `terminal.ts`), its layers with the state in memory (`layers.ts`), and the `--offline` rule model (`offline.ts`).                                                                                                               |
| `bundled.ts`                                        | The Source packages that the command brings.                                                                                                                                                                                                                                       |
| `ports.ts`, `model-check.ts`, `start-failure.ts`    | The check of the two ports, the check of a model endpoint, and the plain message of a start that failed.                                                                                                                                                                           |

Rules:

- The core does no I/O. It does not import HTTP, SQL or the file system.
- An adapter does not need the Engine itself. It uses a port: `Inbox` for Triggers, `EngineCalls` for the agent runtime (Reports, hand-backs, context follows). The Engine reaches the agent runtime only through durable effects, and reads session activity from `Activities`, so the layers have no cycle.
  This prevents a dependency cycle between the Engine and the Executor.
- Each file has one concept. The first line of each file tells its purpose.

### 1.1 The Engine and its parts

The Engine (`packages/core/src/core/engine.ts`) is a facade, as in dsh-superagent: each command is one Store transaction around one call of a part, and each caller gets the role it needs (`EngineForSources`, `EngineForRuntime`, `EngineForExecutor`, `EngineForPeople`), not the whole Engine. The parts (`packages/core/src/core/engine/`) share one base (`part.ts`, dsh `EnginePart`): the ports, the clock, `command` (one transaction, then the Evals it queued), `apply` (the only place a lifecycle step's effects happen: the Ticket's save, the Executor's work, the Ticket timers of `timers.ts`), and the writes of Threads and Decisions.

| Part             | Owns                                                                                                           | dsh part      |
| ---------------- | -------------------------------------------------------------------------------------------------------------- | ------------- |
| `replies.ts`     | What the Engine says: replies, a Ticket's messages, the held acknowledgement                                   | `Replies`     |
| `tickets.ts`     | The Ticket aggregate: Inputs, membership, the end and what it lets go, the waits, the watches, a person's stop | `Tickets`     |
| `assignments.ts` | The Executor's facts, Reports and what each one causes, the restart rule, the self-repair pass                 | `Assignments` |
| `evals.ts`       | The Evals of a Thread: the gate, one assessment, the judgement carried out, the batch queue                    | `Evals`       |
| `intake.ts`      | A Trigger comes in once: an Approval's answer, the Tickets it reaches, or the Eval queue                       | `Intake`      |

Each part file composes smaller modules of the same folder, one for each responsibility, so that each file holds one responsibility: for example `tickets.ts` joins `ticket/ownership.ts`, `ticket/work.ts`, `ticket/waits.ts`, `ticket/commands.ts` and `ticket/watches.ts`; `evals.ts` joins `eval/gate.ts`, `eval/accept.ts`, `eval/attach.ts`, `eval/judgements.ts` and `eval/run.ts`; `assignments.ts` joins `reports.ts`, `restart.ts` and `repair.ts`. `assignments.ts` itself records external calls with unknown outcomes and a person's acknowledgement, including after a Ticket ends. `eval/run.ts` rechecks the Policy and commits the judgement and the batch together. `eval/judgements.ts` also records unavailable assessments and bounds the retries of an expired Eval. `ticket/commands.ts` holds the Source-bound Thread commands too; each command keeps its full transaction. The base `part.ts` holds `apply` and the writes of Threads and Decisions itself, and `service.ts` holds the commands with the roles.

The same pattern holds in the rest of `src/`: a file that other modules import (`core/effects.ts` with `core/effect/queue.ts`, `agent/loop.ts`, `tools/mcp.ts`, `app/config.ts` with `app/config/policy.ts`, `executor/reconcile.ts` with `executor/reconcile-write.ts`) keeps its exports, and a responsibility of its own is in a module next to it, each with a first line that says what it owns. A file is not cut to meet a line count: `core/ports.ts` holds the four ports, `executor/guard.ts` holds the whole tool guard (the current Mandate authority, the tiers and the approval exchange), and `executor/agent.ts` holds the runtime with its launch, delivery and halt commands.

The lifecycle's `ticket.ts` holds the four Ticket-level steps: open, end, resume and replace. `core/membership.ts` keeps the steps that change a Ticket and a Thread together, and reads and updates the Thread's member map.

The lifecycle's `restart.ts` also decides whether an Assignment still waits after its Reports and Inputs. `core/models/ticket.ts` keeps the Ticket schema with `TicketInput`, the input record and its delivery identity.

The parts are built in that order; each one gets the parts it calls. The base gets the Evals' `drain` last, so a command can run the Evals it queued after its commit.

### 1.2 Host tool construction and execution

`executor/host/tools.ts` registers the Ticket application's host tools. Each group keeps its factory and execution
rules together. A short write uses the `transaction` rule: the ownership check and the write run in the same
Engine transaction. A read or a tool that protects its own work uses `direct`. Long-running scripts, helpers and
tools that can wait for an Approval do not hold that transaction while they run.

`host/tool-catalog.ts` builds the names and execution rules from those registrations. Duplicate registrations,
duplicate implementations and a factory that returns an unregistered tool are wiring errors. The catalog keeps
the names of conditional tools even when a session does not offer them: a crash may have left an earlier call.

`AgentExecutor` gives the catalog to the spec builder, the loop hooks, the call runner and transcript repair.
Evidence checks, scripts, helpers and watches receive its names. These modules import the interface or receive
the names; they do not import the built-in implementations. Adding a host tool changes its implementation and
registration, not separate privilege and transaction lists. This is an internal interface, not a plugin facility.

### 1.3 What a plugin adds, and where it goes

A plugin author declares parts in `plugins/contribution.ts`; `plugins/validate.ts` checks what a plugin answered.
`plugins/loaded.ts` collects the answer as one loaded plugin, and `plugins/conflict.ts` says whether the loaded
plugins can work together. `plugins/load.ts` imports and builds plugins, checks names together and
[redacts each plugin's parts for the secrets handed to that plugin](015-plugin-trust.md#secret-redaction). Only values of `env:` references are
secrets; `plugins/redact.ts` owns the redactor, `plugins/redact/handed.ts` owns who was handed which secret (a plugin,
a command, a tool server), and a plugin's Source reaches the Inbox only through a redacting one
(`redactSource` in `plugins/redact/bind.ts`). `app/layers.ts` gives each tool server's redactor to the Toolbox as a function. `app/model-redactor.ts` owns which secrets each answering model was handed, and `llm/redact.ts` owns the model crossing: free text and failures are redacted, tool calls are never rewritten. Discovery gives `plugins/load.ts` the list of files with its trust context. When `pluginTrust` is `required`,
the loader imports the captured copy of the approved bytes, not the original file. `plugins/trust.ts` owns the lock
and the fingerprints, `plugins/trust/snapshot.ts` and `plugins/trust/cache.ts` the snapshots, and
`plugins/trust/runtime.ts` the check at load time. Host code that loads plugins itself follows
[014](014-plugin-reference.md), section 15. Tests use `@haumea/core/testing` to establish test context.

| Part               | Goes to                                             | Rule                                                                                                                         |
| ------------------ | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `sources`          | The Source registry (`PluginKinds`).                | Config creates instances; the Policy controls admission.                                                                     |
| `tools`            | The Toolbox beside tool server tools.               | Each call passes the guard; `haumea_` is reserved.                                                                           |
| `hooks`            | The call gates (`ToolGates`) and the activity feed. | Refuse or require confirmation; observe results and activity. No permission grant.                                           |
| `commands`         | The CLI.                                            | Runs as the person at the terminal.                                                                                          |
| `notes`            | The worker prompt.                                  | Facts to check, with no authority.                                                                                           |
| `skills`           | The prompt catalog and `haumea_skill`.              | Registered guidance, read on demand; no authority.                                                                           |
| `agents`           | `haumea_delegate`.                                  | Named instructions and tool narrowing; calls keep the parent's checks and Journal.                                           |
| `models`           | Model role selection and HTTP clients.              | Config selects endpoints; an `env:` key is [removed from its text](015-plugin-trust.md#secret-redaction); no tool authority. |
| `panels`           | Dashboard read routes.                              | Checked display blocks only.                                                                                                 |
| `status`           | Dashboard plugin rows (`statuses` after loading).   | Bounded display text only.                                                                                                   |
| `start`            | The serving process (`starts` after loading).       | Starts shared clients and closes them at shutdown.                                                                           |
| `api`              | The loader's version check.                         | An incompatible contract stops loading.                                                                                      |
| `haumea.configure` | Settings decoding before parts are built.           | Resolves config values, then checks the returned parts.                                                                      |

`LoadedPlugin` also carries `name`, optional `origin` and `settingsPending`. Its inventories are documented in
[014](014-plugin-reference.md), section 12.2. The Executor receives the call gates through `executor/tool/gates.ts`; hooks do not
own the Policy. The call path checks current ownership, the tool tier, hook objections and the tool guard.
A call the Policy denies reaches no hook. The host-tool catalog of section 1.2 stays closed to plugins.

## 2 Dependencies

haumea uses Effect as its runtime. A plan to use less of it in the core is in [004](004-roadmap.md), section 3.6.

haumea has five runtime packages:

| Package                       | Use                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `effect`                      | The runtime, Schema, HTTP, JWT, SQL, AI (`LanguageModel`, `Tool`, `McpClient`)                               |
| `@effect/platform-node`       | The Node HTTP server, the child processes and the runtime                                                    |
| `@effect/ai-openai-compat`    | The client for an OpenAI-compatible model endpoint                                                           |
| `@effect/sql-sqlite-node`     | SQLite through `node:sqlite`. It has no native build step.                                                   |
| `@earendil-works/pi-codemode` | The QuickJS sandbox of `haumea_code` and of stored scripts ([008 Agents at work](008-agents.md), section 7). |

The QuickJS sandbox of `haumea_code` is the only package that haumea takes from pi.
For two other parts, pi is the reference design, and the code is haumea's own:

| pi package      | What haumea takes from it                                                                                            |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| `pi-agent-core` | The loop: model turns and tool rounds, steering at turn boundaries, `beforeToolCall`, terminate.                     |
| `pi-durable`    | Commit before show, the intent and outcome of each external call, replay rules, an idempotent inbox, durable timers. |

## 3 Services

Each port is an Effect service (`Context.Service`). A layer gives each service.
The table has the services that a reader meets first. `Owner` is the directory that declares the service.

| Service         | Owner    | Layers                                        | Function                                                                                                                                                           |
| --------------- | -------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Store`         | core     | `SqliteStore`, `MemoryStore`                  | Triggers, Threads, Tickets and Decisions. `transact` runs one unit of work.                                                                                        |
| `Journal`       | agent    | `SqliteJournal`, `MemoryJournal`              | Transcripts, tool-call intents and outcomes, and the inbox of each Ticket.                                                                                         |
| `Timers`        | core     | `SqliteTimers`, `MemoryTimers`                | Durable wake-ups. `runTimers` fires the due ones.                                                                                                                  |
| `EffectQueue`   | core     | `SqliteEffects`, `MemoryEffects`              | Durable effects: stored in a decision's transaction, run after it (dsh `app/effects.ts`).                                                                          |
| `Receipts`      | core     | `SqliteReceipts`, `MemoryReceipts`            | Each outbound Channel message, its state and its attempts (the outbox).                                                                                            |
| `ApprovalLog`   | core     | `SqliteApprovalLog`, `MemoryApprovalLog`      | Each Approval request and its state, so a late answer is recognized after a restart.                                                                               |
| `PolicySource`  | core     | `ConfiguredPolicy`                            | The Policy in force: the newest revision of `PolicyStore` (SQLite `policy_revision`; `policy` in the config is revision 1 of a new state).                         |
| `Outbox`        | core     | `OutboxLive`                                  | Stores each outbound message with its `reply` effect, in the caller's transaction. Cannot fail.                                                                    |
| `Channels`      | core     | `SourceChannels`                              | The Source senders (they can fail), the notes for agents, and which scopes each Source listens to. Only the `reply` effect sends with it.                          |
| `Sources`       | sources  | `Sources.layer`                               | The Source instances of the config, loaded with the kinds of the catalog.                                                                                          |
| `HaumeaConfig`  | app      | `HaumeaConfig.layer`                          | The config file, decoded strictly, with `env:` references filled.                                                                                                  |
| `Assessor`      | core     | `Orchestrator` (the default), `ModelAssessor` | The assessment of each candidate: the long-lived orchestrator, or one model call ([006 Evals and routing](006-routing.md), section 2).                             |
| `Executor`      | core     | `QueuedExecutor`                              | Queues the launch, delivery and halt of Assignments as durable effects (dsh `Executor`); `holds` tells the self-repair pass what it still holds for an Assignment. |
| `AgentRuntime`  | executor | `AgentExecutor`                               | The agent loop of each Ticket, bound to its current Assignment. The effects drive it.                                                                              |
| `Approvals`     | core     | `Approvals.layer`                             | Holds the Approvals that wait for a person. Expiry uses a durable timer.                                                                                           |
| `Engine`        | core     | `Engine.layer`                                | The only writer of the domain state.                                                                                                                               |
| `Inbox`         | sources  | `IntakeLive`                                  | Admits each received Trigger with `Engine.admit`, then gives queued ones to the Eval loop.                                                                         |
| `Toolbox`       | tools    | `ConfiguredToolbox`                           | Connects to the MCP servers of `mcp` and lists their tools.                                                                                                        |
| `Llm`           | app      | `ConfiguredLlm`                               | The worker and assessor models, each on the main endpoint or a named plugin endpoint.                                                                              |
| `PolicyStore`   | core     | SQLite, memory                                | The saved revisions of the Policy. `PolicySource` reads the newest one.                                                                                            |
| `EngineCalls`   | executor | `EngineCalls.fromEngine`                      | What the host tools ask of the Engine: `report`, `handback`, `unrelated`, `follow`.                                                                                |
| `Activities`    | executor | one layer                                     | The agent sessions that run now. The stall watch and the dashboard read it.                                                                                        |
| `HealthBoard`   | core     | one layer                                     | The state of each background part, by name. `/health` and the dashboard read it.                                                                                   |
| `ScheduleBook`  | core     | `packages/core/src/app/chat-schedules.ts`     | The schedules that people set in chat, with their rules.                                                                                                           |
| `Lessons`       | core     | `SqliteLessons`, `MemoryLessons`              | The facts haumea keeps from one Ticket for the Tickets after it ([008 Agents at work](008-agents.md), section 11).                                                 |
| `StoredScripts` | executor | one layer                                     | The reviewed scripts of `scripts.path`.                                                                                                                            |
| `ModelUsage`    | app      | one layer                                     | The model requests and tokens since the start.                                                                                                                     |

### 3.1 The order of the start

`apps/cli/src/serve.ts` is the composition root of `haumea serve`. It builds the layers in this order, and each
group is built once, after every group under it:

1. Setup: read the config, export spans and logs, load the plugins.
2. Platform: the HTTP client and the Node services (files, child processes).
3. State: take the lock of the state file and open it. A second haumea on the same home stops here. Then
   `apps/cli/src/ports.ts` checks that the two ports can be opened, and opens neither yet: a start on a taken port
   stops here, before the first write to the state, so the Policy stays where it was.
4. Plugins: run each plugin's `start`, for as long as haumea serves.
5. Registry: check each Source's settings against its kind (`serve/checked-sources.ts`), then load each Source.
6. Stores: the durable records (`Store`, `Journal`, `Timers`, the effect queue, the outbox receipts, the Approval
   log, then `Approvals`) and the queues in memory that every later part shares.
7. Delivery: the Source senders (`Channels`), and the `Outbox` that sends each reply through them. Two tags, so the
   `reply` effect cannot be given the outbox by mistake.
8. Models: the model endpoints (`Llm`), the tool servers (`Toolbox`), the scripts and the destinations.
9. Work: the `Assessor`, the `Engine`, `QueuedExecutor` and the `AgentRuntime`, and the effects that connect them.
   Then `serve/model-start.ts` asks each role's model once. A model that does not answer is `degraded` from the
   first second; it does not stop the start.
10. Listener: open the Sources' port. Not earlier: a port that is open before its routes are served takes a
    request and never answers it.
11. Serving: the Source routes, `/health` and `/ready` (section 3.3), the background intakes of the Sources, the
    runtime (section 3.2), the start banner (`serve/banner.ts`), and the operator's dashboard on its own loopback
    listener ([010 The operator's dashboard](010-dashboard.md)).

A start that fails for a reason a person can repair prints one plain message (`apps/cli/src/start-failure.ts`).

### 3.2 The runtime

The runtime (`packages/core/src/app/runtime.ts`) is the background work of haumea. It combines the timer and effect handlers and rejects duplicate kinds. `haumea serve` (`apps/cli/src/serve.ts`), `haumea ask` and the execution tests run the same one; only the adapters are different. It starts these parts, in this order:

1. The restart rule (`Engine.restartTickets`), then the cut Evals (`Engine.resumeEvals`).
2. Every minute, the self-repair pass and the stall watch ([007 Durable execution](007-execution.md), section 6).
3. The timer runner and the effect runner. The effect runner waits until the restart rule has decided every open Ticket: an effect that was stored before the stop must not wake an Assignment that the rule is about to replace.
4. The Eval loop of admitted Triggers (`evals` on the health board).

Each loop runs under the health board (`supervised`, `packages/core/src/core/health.ts`, dsh `HealthBoard`): a loop that dies writes why to the board and the log, and starts again after 5 seconds.
The board also names a timer whose handler keeps failing (`timer handlers`), an effect that failed 3 times or more (`effect retries`), the connection of each tool server (`tools: <server>`), and the model of each role (`model: worker`, `model: assessor`; `packages/core/src/llm/health.ts`): a request that the endpoint fails turns the entry to `degraded` with the cause in plain words, and the next answer turns it to `ok`.

### 3.3 The health route

The Sources' port (`http.port`, default 3978) has two probe routes (`packages/core/src/health-route.ts`). The dashboard's port has neither. Both read the health board and name parts only; the details are on the dashboard.

`/health` is for a liveness probe:

| State of the board                                                                                                                 | Answer                        | Why                                        |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------ |
| All parts run                                                                                                                      | 200                           |                                            |
| `error`: a background loop died                                                                                                    | 503, with the names           | A restart can repair it.                   |
| `degraded`: a tool server or a model endpoint that is down, an effect or a timer that keeps failing (a restart does not repair it) | 200, with `degraded: <names>` | A probe must not restart haumea in a loop. |

`/ready` is for a monitor: can haumea do work now? It answers JSON, `{ "ready", "state", "failed", "degraded", "see" }`; `see` is one sentence that names the dashboard's Overview. The status is 503 when a background loop died or when a model does not answer (a `model: <role>` entry is `degraded`), and 200 in every other case: with a tool server down, the other tools still work. Liveness and readiness are apart so that a model endpoint that is down gives an alert and no restart loop. haumea still stores each event while it is not ready, so `/ready` must not decide where a load balancer sends events ([011](011-setup.md), section 3.6).

## 4 Models

haumea calls a model through the OpenAI chat completions API. The main endpoint is `models.url` with
`models.apiKey`: LiteLLM, or the compatible endpoint of a provider. A plugin can add a named endpoint, or be the
model itself (`generate`); a role selects it as `plugin:<name>` ([014](014-plugin-reference.md), section 8).

- The worker model (`models.worker`) runs the agents of the Tickets.
- The assessor model (`models.assessor`, or `assessment.model`) runs the assessments. A smaller model is
  sufficient.

The model assessor (`packages/core/src/assessor/model.ts`) offers one tool, `assessment`, and its prompt asks for
that call. The tool choice is not forced, because some models refuse a forced tool call. An answer without the
call ends the Eval as `unavailable`. The assessor decodes the arguments with a Schema. The orchestrator decides
with its own tool, `orchestrator_decide` ([006](006-routing.md), section 2).

`packages/core/src/llm/health.ts` keeps the health entry of each role (`model: worker`, `model: assessor`), and
`packages/core/src/llm/redact.ts` removes the secrets of the answering model from its free text
([015](015-plugin-trust.md), section 5).

## 5 Configuration

The keys of the config file, `env:` references and the rules of a secret are in
[011 Setup and plugins](011-setup.md), section 3.7. The config is decoded strictly
(`packages/core/src/app/config/schema.ts`): a key that the schema does not know stops the start.

Rules that the code holds for every setup:

- A tool server started as a command gets only the basics of haumea's environment (`INHERITED_ENV` in `packages/core/src/tools/mcp.ts`), not its secrets; a variable it needs is named in the server's `env`.
- Each Source route and each dashboard route reads at most 5 MiB of a request body (`packages/core/src/sources/body.ts`).
- In a model's prompt, each line of what a sender wrote starts with `> ` and a sender's name has no bracket, so a message cannot pose as the header of another person's message (`packages/core/src/core/quote.ts`).
- The gate, the tool guard and both assessors read the same Policy. There is no second copy.

## 6 Checks

| Command            | Check                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`   | TypeScript, strict, with `exactOptionalPropertyTypes`, in every package and the dashboard's page (`apps/web`)                               |
| `pnpm lint`        | oxlint with the vendored anti-slop rules (`tools/oxlint/anti-slop`), with the Effect rules                                                  |
| `pnpm fmt:check`   | oxfmt                                                                                                                                       |
| `pnpm test`        | vitest and `@effect/vitest`. No test calls a real model or a real server.                                                                   |
| `pnpm check`       | All of the above                                                                                                                            |
| `pnpm test:sqlite` | The same tests, with every Engine suite on SQLite in place of the memory Store                                                              |
| `pnpm coverage`    | The tests with coverage of `src/`. It fails below 80% of statements or of branches, for all the code or for one package alone.              |
| `pnpm golden`      | The real assessor model judges candidates with known answers (`packages/core/test/golden/`). It costs tokens, so it is not in `pnpm check`. |

The anti-slop rules have an effect on the code style:

- Parse data at the trust boundary with a Schema. Do not use `typeof` checks.
- Use `Data.taggedEnum` and `$match` for unions. Do not write `_tag` by hand.
- Do not import a `make*` constructor into runtime code.
- Put a blank line between statements. `oxlint --fix` adds them.
  Run `oxlint --fix` and `oxfmt` two times. Line wraps can need a second pass.
