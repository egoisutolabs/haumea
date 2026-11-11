# 003 Architecture

This document maps the concepts of [001 Concepts](001-concepts.md) to modules, services and layers.
It is the map of the code. The documents 006 to 010 tell how each part works.
Language: ASD-STE100 (Simplified Technical English).

| To know                                                                    | Read                                             |
| -------------------------------------------------------------------------- | ------------------------------------------------ |
| Where a module is, and what it can import                                  | Section 1                                        |
| Which service does what, and the order of the start                        | Section 3                                        |
| The keys of the config file                                                | Section 5                                        |
| How a Trigger gets its Decision, and how a message finds its Ticket        | [006 Evals and routing](006-routing.md)          |
| How work survives a crash: effects, Assignments, timers, the outbox, state | [007 Durable execution](007-execution.md)        |
| How an agent works, and what it can ask the host to do                     | [008 Agents at work](008-agents.md)              |
| How haumea connects to other systems                                       | [009 Sources and tool servers](009-sources.md)   |
| What the person who looks after haumea sees and can do                     | [010 The operator's dashboard](010-dashboard.md) |

## 1 Layers of the code

![Layers of the code: main.ts, adapters, agent, core](images/layers.svg)

haumea is one workspace of packages (pnpm workspaces, with Turborepo for the tasks):

| Package           | Directory         | Contents                                                                                                   | Can import                      |
| ----------------- | ----------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `@haumea/core`    | `packages/core`   | The runtime: the Engine, the Policy, the agents, the state, the dashboard's API, the plugin contract.      | `effect`                        |
| `@haumea/teams`   | `plugins/teams`   | The Microsoft Teams Source.                                                                                | `@haumea/core/plugin`, `effect` |
| `@haumea/github`  | `plugins/github`  | The GitHub Source.                                                                                         | `@haumea/core/plugin`, `effect` |
| `@haumea/datadog` | `plugins/datadog` | The Datadog Source.                                                                                        | `@haumea/core/plugin`, `effect` |
| `@haumea/webhook` | `plugins/webhook` | The generic webhook Source.                                                                                | `@haumea/core/plugin`, `effect` |
| `haumea`          | `apps/cli`        | The `haumea` command (`src/cli`), the composition root (`src/serve.ts`), the terminal harness (`src/dev`). | every package                   |
| `haumea-web`      | `apps/web`        | The dashboard's page (React). Its build is copied into the `haumea` package.                               | nothing of the other packages   |

- A Source is a plugin package. Its default export is a plugin, the same as a plugin file of a person's setup
  ([011 Setup and plugins](011-setup.md), section 4). `apps/cli/src/bundled.ts` lists the ones the command brings.
- A plugin package imports one entry of the runtime, `@haumea/core/plugin`, and nothing else of it
  (`apps/cli/test/boundaries.test.ts` checks this). So the runtime can change without a change of a plugin.
- The runtime names no Source of a provider. Its own catalog has one kind: the conversation of the dashboard.
- In a checkout, a package's `exports` lead to its TypeScript sources, and Node runs them as they are. A release
  runs the built JavaScript in `dist` (`tools/build.mjs`), because Node does not strip types under `node_modules`.

The directories of `packages/core/src`:

| Directory                | Contents                                                                                                                     | Can import                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `core`                   | The domain: records, Policy, the Engine and its parts (`core/engine/`), ports, Approvals, Timers.                            | `effect`                                                                            |
| `agent`                  | The agent loop, the tool shape and the Journal port.                                                                         | `core`, `effect`, `effect/ai`                                                       |
| `sources`                | The Source contract, the catalog of kinds, the registry, the Inbox, and one module for each kind.                            | `core`, `app/config`, `effect`                                                      |
| `executor`               | The agent Executor and the tool guard.                                                                                       | `core`, `agent`, `tools`, `llm`                                                     |
| `assessor`               | The model assessor.                                                                                                          | `core`, `llm`                                                                       |
| `orchestrator`           | The long-lived orchestrator.                                                                                                 | `core`, `agent`, `assessor`, `llm`                                                  |
| `tools`                  | The MCP Toolbox.                                                                                                             | `agent`, `effect/ai`                                                                |
| `store`                  | State adapters: memory, and SQLite.                                                                                          | `core`, `agent`, `effect/sql`                                                       |
| `admin`                  | The operator's dashboard: its loopback listener, its routes and its page ([010 The operator's dashboard](010-dashboard.md)). | `core`, `agent`, `executor/activity`, `sources`, `tools`, `app/config`, `llm-usage` |
| `app`                    | Glue: the config and the layers it selects, the runtime (the background work), the schedules, retention and telemetry.       | every directory of the package                                                      |
| `llm.ts`, `llm-usage.ts` | The two language models on LiteLLM, and the count of their requests and tokens since the start.                              | `@effect/ai-openai-compat`                                                          |
| `health-route.ts`        | The `/health` route of the public port.                                                                                      | `core`                                                                              |
| `plugins`                | The plugins of a setup: the object a plugin gets, the kind of plain functions, the loader ([011](011-setup.md)).             | `core`, `sources`, `app/config`                                                     |

Rules:

- The core does no I/O. It does not import HTTP, SQL or the file system.
- An adapter does not need the Engine itself. It uses a port: `Inbox` for Triggers, `EngineCalls` for the agent runtime (Reports, hand-backs, follows). The Engine reaches the agent runtime only through durable effects, and reads session activity from `Activities`, so the layers have no cycle.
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

Each part file composes smaller modules of the same folder, one for each responsibility, so that no file is over about 150 lines: for example `tickets.ts` joins `ticket-ownership.ts`, `ticket-work.ts`, `ticket-waits.ts`, `ticket-commands.ts` and `ticket-watches.ts`; `evals.ts` joins `eval-gate.ts`, `eval-accept.ts`, `eval-attach.ts`, `eval-verdicts.ts` and `eval-run.ts`; `assignments.ts` joins `reports.ts`, `restart.ts` and `repair.ts`. The same pattern holds in the rest of `src/`: a file that other modules import (`core/effects.ts`, `core/ports.ts`, `executor/agent.ts`, `agent/loop.ts`, `tools/mcp.ts`, `app/config.ts`) keeps its exports, and the code behind them is in the modules next to it, each with a first line that says what it owns.

The parts are built in that order; each one gets the parts it calls. The base gets the Evals' `drain` last, so a command can run the Evals it queued after its commit.

## 2 Dependencies

haumea has five runtime packages:

| Package                       | Use                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `effect`                      | The runtime, Schema, HTTP, JWT, SQL, AI (`LanguageModel`, `Tool`, `McpClient`)                               |
| `@effect/platform-node`       | The Node HTTP server, the child processes and the runtime                                                    |
| `@effect/ai-openai-compat`    | The OpenAI-compatible client for LiteLLM                                                                     |
| `@effect/sql-sqlite-node`     | SQLite through `node:sqlite`. It has no native build step.                                                   |
| `@earendil-works/pi-codemode` | The QuickJS sandbox of `haumea_code` and of stored scripts ([008 Agents at work](008-agents.md), section 7). |

The code mode sandbox is the only package that haumea takes from pi.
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
| `Inbox`         | sources  | `IntakeLive`                                  | Admits each received Trigger with `Engine.admit`, then gives queued ones to the Eval pump.                                                                         |
| `Toolbox`       | tools    | `ConfiguredToolbox`                           | Connects to the MCP servers of `mcp` and lists their tools.                                                                                                        |
| `Llm`           | app      | `ConfiguredLlm`                               | The worker model and the assessor model, on one LiteLLM client.                                                                                                    |
| `PolicyStore`   | core     | SQLite, memory                                | The saved revisions of the Policy. `PolicySource` reads the newest one.                                                                                            |
| `EngineCalls`   | executor | `EngineCalls.fromEngine`                      | What the host tools ask of the Engine: `report`, `handback`, `unrelated`, `follow`.                                                                                |
| `Activities`    | executor | one layer                                     | The agent sessions that run now. The stall watch and the dashboard read it.                                                                                        |
| `HealthBoard`   | core     | one layer                                     | The state of each background part, by name. `/health` and the dashboard read it.                                                                                   |
| `ScheduleBook`  | core     | `packages/core/src/app/chat-schedules.ts`     | The schedules that people set in chat, with their rules.                                                                                                           |
| `Lessons`       | core     | `SqliteLessons`, `MemoryLessons`              | The facts haumea keeps from one Ticket for the Tickets after it ([008 Agents at work](008-agents.md), section 11).                                                 |
| `StoredScripts` | executor | one layer                                     | The reviewed scripts of `scripts.path`.                                                                                                                            |
| `ModelUsage`    | app      | one layer                                     | The model requests and tokens since the start.                                                                                                                     |

### 3.1 The order of the start

`main.ts` builds the layers in this order:

1. The config: `HaumeaConfig`, then the Source instances (`Sources`).
2. State: the SQLite Store, Journal, Timers, effect queue, outbox receipts and Approval log on `state.path`, then `Approvals`.
3. Shared queues, the Policy and the settings: `Admitted`, `Activities`, `PolicySource`, and the settings of each part.
4. `Outbox` (`OutboxLive`), and the `reply` effect handler on `Channels`: the senders of the registry, with an `HttpClient`. Two tags, so the `reply` effect cannot be given the outbox by mistake.
5. Agents: `Llm` and `Toolbox`, then the `AgentRuntime` and the `Assessor`.
6. `QueuedExecutor`, the `Engine`, then `Inbox` (`IntakeLive`) and the execution effect handlers.
7. The runtime (section 3.2).
8. HTTP: the routes of the enabled Source instances, and `/health` (section 3.3). The background intakes of the instances start too.
9. The operator's dashboard, on its own listener ([010 The operator's dashboard](010-dashboard.md)).

### 3.2 The runtime

The runtime (`packages/core/src/app/runtime.ts`) is the background work of haumea. `main.ts`, `pnpm ask` and the execution tests run the same one; only the adapters are different. It starts these parts, in this order:

1. The restart rule (`Engine.restartTickets`), then the cut Evals (`Engine.resumeEvals`).
2. Every minute, the self-repair pass and the stall watch ([007 Durable execution](007-execution.md), section 6).
3. The timer runner and the effect runner. The effect runner waits until the restart rule has decided every open Ticket: an effect that was stored before the stop must not wake an Assignment that the rule is about to replace.
4. The Eval pump of admitted Triggers.

Each loop runs under the health board (`supervised`, `packages/core/src/core/health.ts`, dsh `HealthBoard`): a loop that dies writes why to the board and the log, and starts again after 5 seconds.
The board also names a timer whose handler keeps failing (`timer handlers`), an effect that failed 3 times or more (`effect retries`), and the connection of each tool server (`tools: <server>`).

### 3.3 The health route

`/health` is for a liveness probe. It reads the health board:

| State of the board                                                                                             | Answer                        | Why                                        |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------------ |
| All parts run                                                                                                  | 200                           |                                            |
| `error`: a background loop died                                                                                | 503, with the names           | A restart can repair it.                   |
| `degraded`: a tool server that is down, an effect or a timer that keeps failing (a restart does not repair it) | 200, with `degraded: <names>` | A probe must not restart haumea in a loop. |

## 4 Models

All model calls go to LiteLLM. haumea uses the OpenAI chat completions API (`LITELLM_URL`).
LiteLLM sends each call to the model that its configuration names.

- The worker model (`HAUMEA_WORKER_MODEL`) runs the agents of the Tickets.
- The assessor model (`HAUMEA_ASSESSOR_MODEL`) runs the assessments. A smaller model is sufficient.

The assessor sends one tool, `assessment`, with `toolChoice: "required"`.
Thus the model must answer with that tool call. The assessor decodes the arguments with a Schema.

## 5 Configuration

haumea reads one config file: the one `HAUMEA_CONFIG` names, or `haumea.json` in the directory it starts in, or the one of the home directory `~/.config/haumea` ([011 Setup and plugins](011-setup.md)). The secrets file `.env` next to it is read under the environment. A path in the file is relative to the file. `haumea.example.json` shows every part.

| Key                                         | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `http.port`, `http.adminPort`, `state.path` | The HTTP port of the Sources (default 3978), the port of the operator's dashboard on the loopback address (default 3979, [010 The operator's dashboard](010-dashboard.md)), and the SQLite file (default `state/haumea.db` next to the config).                                                                                                                                                                                                                                                                                   |
| `state.keepDays`                            | Remove the Journal of a Ticket this many days after it ended ([007 Durable execution](007-execution.md), section 8.1). Not set: nothing is removed.                                                                                                                                                                                                                                                                                                                                                                               |
| `models`                                    | The LiteLLM URL and key, and the worker and assessor model names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `assessment`                                | `implementation` (`orchestrator` or `model`), `model`, `prompt`, `timeoutSeconds`, `retries`, and the orchestrator limits.                                                                                                                                                                                                                                                                                                                                                                                                        |
| `services`                                  | The service catalog (`packages/core/src/app/catalog.ts`): per service its `repo` (GitHub `owner/name`), `datadogService`, `jenkinsJobs`, `owners`, `channel`. The worker prompt lists it, so an agent reads the right code and knows whom a service belongs to.                                                                                                                                                                                                                                                                   |
| `destinations`                              | Where an agent may ask for help outside its Ticket's conversations ([008 Agents at work](008-agents.md), section 9): `id`, `description`, `channel`, and `thread` when the answers should reach the Ticket.                                                                                                                                                                                                                                                                                                                       |
| `observability.otlp`                        | `url` (the base URL of an OpenTelemetry collector) and `headers`. When set, the spans of each model request and tool call, the log lines and the metrics go there (`packages/core/src/app/telemetry.ts`), under the service name `haumea`. The log stays on stdout too. Not set: nothing leaves the process.                                                                                                                                                                                                                      |
| `agents`                                    | `maxWorkers`, `maxTurns`, `maxResultChars` (the most characters of one tool result in a history, default 40000), `compactAtTokens` and `keepTokens` ([008 Agents at work](008-agents.md), section 2.3), `prompt` of the worker agents; `code` (`timeoutSeconds`, `maxTimeoutSeconds`, `maxCalls`, `maxOutputChars`): the limits of `haumea_code` scripts ([008 Agents at work](008-agents.md), section 7); `delegate` (`maxTurns`, `timeoutSeconds`, `maxOutputChars`): the limits of a helper (section 10 of the same document). |
| `sources`                                   | The Source instances: `kind`, `enabled` and `settings` for each id.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `policy`                                    | The Policy of the first start: the gate, the rules, the accept mode and the tool tiers. Each part in `policy.sources` must name a configured Source. After the first start the Policy is in the state ([002 Policy](002-policy.md), section 1).                                                                                                                                                                                                                                                                                   |
| `mcp`                                       | The MCP servers ([009 Sources and tool servers](009-sources.md), section 7).                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `schedules`                                 | The crons that make Triggers of the `schedule` Source ([008 Agents at work](008-agents.md), section 6).                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `scripts`                                   | `path`: the directory of the stored scripts ([008 Agents at work](008-agents.md), section 8).                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Rules:

- A key that the schema does not know is an error. A mistake in the config stops the start.
- A string `env:NAME` reads the environment variable `NAME`. Keep secrets in the environment, not in the file. A variable that is not set stops the start, with its name.
- A string `env?:NAME` is the same for a setting that can be left out: when the variable is not set, the key (or the list item) is taken out of the config, as if the file did not have it. So a setting that the config needs is still refused, and a secret is never an empty text. Use it for the optional variables of a tool server, such as `"env": { "CRM": "env?:CRM" }`.
- A variable that is set to nothing counts as not set: an empty secret would let anyone sign a request, and the secret checks of the Sources refuse an empty secret too.
- A tool server started as a command gets only the basics of haumea's environment (`INHERITED_ENV` in `packages/core/src/tools/mcp.ts`), not its secrets; a variable it needs is named in the server's `env`.
- Each Source route and each dashboard route reads at most 5 MiB of a request body (`packages/core/src/sources/body.ts`).
- In a model's prompt, each line of what a sender wrote starts with `> ` and a sender's name has no bracket, so a message cannot pose as the header of another person's message (`packages/core/src/core/quote.ts`).
- The gate, the tool guard and both assessors read the same Policy. There is no second copy.

## 6 Checks

| Command              | Check                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`     | TypeScript, strict, with `exactOptionalPropertyTypes`                                                                                       |
| `pnpm web:typecheck` | The same for the dashboard's page (`web/`)                                                                                                  |
| `pnpm lint`          | oxlint with the vendored anti-slop rules (`tools/oxlint/anti-slop`), with the Effect rules                                                  |
| `pnpm fmt:check`     | oxfmt                                                                                                                                       |
| `pnpm test`          | vitest and `@effect/vitest`. No test calls a real model or a real server.                                                                   |
| `pnpm check`         | All of the above                                                                                                                            |
| `pnpm test:sqlite`   | The same tests, with every Engine suite on SQLite in place of the memory Store                                                              |
| `pnpm coverage`      | The tests with coverage of `src/`. It fails below 80% of statements or of branches.                                                         |
| `pnpm golden`        | The real assessor model judges candidates with known answers (`packages/core/test/golden/`). It costs tokens, so it is not in `pnpm check`. |

The anti-slop rules have an effect on the code style:

- Parse data at the trust boundary with a Schema. Do not use `typeof` checks.
- Use `Data.taggedEnum` and `$match` for unions. Do not write `_tag` by hand.
- Do not import a `make*` constructor into runtime code.
- Put a blank line between statements. `oxlint --fix` adds them.
  Run `oxlint --fix` and `oxfmt` two times. Line wraps can need a second pass.
