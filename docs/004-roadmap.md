# 004 Roadmap

This document gives the status of haumea, what is tested against real systems, and the next steps, in order.
haumea is new: version 0.1, with no production users yet.

![Roadmap: the parts that are built and tested, the tests against the real systems that come now, and what comes later](images/roadmap.svg)

## 1 What is built

Each part is in the code and has tests. The column `Proof` tells how strong the tests are.

| Part                                                                                                                                                                                                     | Document                                                                          | Proof                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Domain records, the gate, rule filters, the judgement, revalidation, tool tiers                                                                                                                          | [002](002-policy.md)                                                              | Tests. The assessor also has golden cases with a real model (`pnpm golden`).                   |
| The Policy in the state, as revisions that a person saves in the dashboard                                                                                                                               | [002](002-policy.md)                                                              | Tests.                                                                                         |
| Approvals: cards, text answers, expiry, the second Policy check                                                                                                                                          | [002](002-policy.md)                                                              | Tests. Text answers ran on GitHub.                                                             |
| Eval batching, the orchestrator, hand-backs, context follows, Thread membership                                                                                                                          | [006](006-routing.md)                                                             | Tests with a scripted model.                                                                   |
| Durable execution: effects, Assignments, the restart rule, self-repair, the stall watch                                                                                                                  | [007](007-execution.md)                                                           | Tests on SQLite and on memory. The crash matrix stops the process at each commit.              |
| SQLite state, durable timers, the outbox, retention                                                                                                                                                      | [007](007-execution.md)                                                           | Each case runs on SQLite and on memory.                                                        |
| The agent loop, the Executor, intent and outcome, transcript repair, compaction                                                                                                                          | [008](008-agents.md)                                                              | Tests with a scripted model.                                                                   |
| Evidence before `ready`, verifying, watches, bound Threads, schedules, `haumea_code`, stored scripts, outreach                                                                                           | [008](008-agents.md)                                                              | Tests. Verifying has not run against a real system.                                            |
| Helpers (`haumea_delegate`), Lessons (`haumea_remember`)                                                                                                                                                 | [008](008-agents.md)                                                              | Tests with a scripted model. Each ran one time with a real model and a test tool server.       |
| Setup: `haumea init`, the Policy, Source, tool server and secret commands, `haumea doctor`, `haumea tools`, `haumea service` (launchd, systemd)                                                          | [011](011-setup.md)                                                               | Tests of the files and the commands. The service did not run on a real system.                 |
| Sources: `teams`, `datadog`, `webhook`, `github`, `console`                                                                                                                                              | [009](009-sources.md)                                                             | The translations are tested. Only `github` ran against the real system.                        |
| MCP tool servers: HTTP and child process, connect again after a break                                                                                                                                    | [009](009-sources.md)                                                             | Tests with a test server. The GitHub MCP server ran for real.                                  |
| The operator's dashboard: Ask with live text, Overview, Tickets, Queues, Settings with the Policy editor                                                                                                 | [010](010-dashboard.md)                                                           | The API is tested. The page has component tests (`apps/web/test`), outside the coverage count. |
| Operations: `/health`, `/ready`, the health board, a model check at the start, `haumea backup` and `restore`, OpenTelemetry export, a container image                                                    | [017](017-day-two.md), [003](003-architecture.md)                                 | Tests of the routes, the start, the archive and the restore.                                   |
| Plugins: Source kinds, tools, hooks, commands, notes, skills, helper kinds, model endpoints and custom models, panels and frames, a data store; settings, the trust lock, secret redaction; `haumea dev` | [012](012-plugins.md), [014](014-plugin-reference.md), [015](015-plugin-trust.md) | Tests of the loader, each part and the redactor. No plugin of another team ran.                |
| The testing kit (`@haumea/core/testing`), `haumea plugin test`, `haumea ask --offline`, and the tested examples                                                                                          | [012](012-plugins.md), section 6; [013](013-cookbook.md)                          | Each example has a test that runs in `pnpm check`.                                             |

## 2 What ran against real systems

haumea ran against a real GitHub repository with real models (a worker model and a smaller assessor model), with the cases of [005 GitHub Source](005-github-source.md), section 7.3.

| Case                                                  | Result                                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------- |
| 1 A greeting                                          | Passed: a short reply, no Ticket.                                          |
| 2 A question about a failed run                       | Passed: the right cause, with the run it read.                             |
| 3 A comment from a person who is not allowed          | Not run as written: it needs a third account.                              |
| 4 A failed run, in `observe` and in `auto`            | Passed: `wouldAccept` and nothing posted; then a triage by the rule.       |
| 5 A rerun with an Approval                            | Passed.                                                                    |
| 6 A dispatch, and a confirmation                      | Passed. The worker read the run itself, so the verifying wait did not run. |
| 7 An Approval answer from a person who is not allowed | Not run: it needs a third account.                                         |
| 8 A redelivery                                        | Passed: no second Trigger, Ticket or comment.                              |
| 9 A stop of the process during a tool call            | Passed for a read. A write that a crash cut has not run for real.          |
| 10 An issue assigned to haumea                        | Passed.                                                                    |

Not run against the real system yet: LiteLLM as the gateway, Teams, Datadog, Jenkins and Jira.

## 3 Next steps

### 3.1 Now: tests against the real systems

1. Run haumea on a LiteLLM instance, with the worker model and the assessor model. Make LiteLLM refuse a request for its budget, and check the Report that a person gets.
2. Connect one MCP server of each kind: Datadog, Jenkins, Jira. Record the real tool names, and write the tool rules of the Policy from these names.
3. Send a real Datadog monitor alert and its recovery. Check the Trigger, its `signal`, and a verifying Ticket that the recovery ends.
4. Send a message from a Teams test tenant. Check the JWT check, the reply, an Approval card, and a refused reply that parks.
5. Run the cases 3 and 7 of section 2 with a third account, and stop the process during a write.

### 3.2 Next: the parts of dsh-superagent that haumea does not have

1. The routing tools of the main Session for the orchestrator: `ticket_note`, `ticket_retry`, `trigger_requeue` and `thread_unsubscribe`. A person has these actions in the dashboard ([010](010-dashboard.md), section 3); the orchestrator does not.
2. A notice to the orchestrator when a person writes to a Ticket that exists. Today it gets a notice when a Ticket ends or waits for a person.
3. MCP tools for the orchestrator. Today it reads only the state of haumea, so it cannot read Datadog or Jira to decide.
4. The pages of all Decisions and all Triggers in the dashboard, and the editing of the settings that are not the Policy. Today these settings are the config file, and need a restart.

### 3.3 Later: more Source kinds

The contract is in place ([009 Sources and tool servers](009-sources.md), section 1.1). Each new kind is a plugin ([009](009-sources.md), section 6). A kind that many teams need can become a package in `plugins/`.

1. A bundled `slack` kind: Socket Mode as a `run` intake, Block Kit buttons for Approvals. Today Slack is a plugin with a webhook: the recipe of [013](013-cookbook.md), section 10.
2. `discord`: the gateway as a `run` intake, components for Approvals.
3. `jira`: issue webhooks, and issue comments as a channel.

### 3.4 Later: a workspace for code work

To review the code of a pull request after a failed build, an agent needs the code.

1. Today: the agent reads code through a GitHub MCP server, file by file. The service catalog of the config tells it which repository a service has.
2. Next: a `Workspace` port. It prepares a checkout for a Ticket from `Trigger.meta` (repository, pull request, commit), and gives the agent read tools for it.
3. The port is opaque: a local `git worktree`, a container or a remote sandbox can implement it. The core never sees a path.

### 3.5 Later: operations

1. Remove the receipts of delivered outbox messages after some days. Retention clears the Journal of an ended Ticket today, not the outbox.
2. Push changes to the dashboard. Today the page asks the API again every 1 to 3 seconds.
3. Keep the count of model tokens through a restart, and for each Ticket. Today it is in memory, for the whole process.

### 3.6 Later: less of Effect in the core

haumea uses Effect as its runtime today. Admission results (`GateResult`) and Policy judgements (`Judgement`) are
already plain TypeScript unions, read with native branching. The Engine still runs its commands through Effect, and
validation, the hash of the Policy version and the adapters depend on it. Each further step must keep the
guarantees of [INVARIANTS.md](../INVARIANTS.md).

## 4 Decisions that the first team must make

| Question                                                        | Why it is important                                                                                                                             |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Which Jenkins MCP server?                                       | The tool names and the argument names set the tool rules.                                                                                       |
| Datadog MCP server, or the Datadog API?                         | The Datadog MCP server is in preview. Its tool names can change.                                                                                |
| Does the Jira MCP server accept a token in a header?            | Effect's MCP client does not do OAuth.                                                                                                          |
| Which models does LiteLLM give for the worker and the assessor? | The worker needs reliable tool calls.                                                                                                           |
| Single-tenant or multi-tenant bot?                              | It sets the token URL and the JWT issuers. haumea supports single tenant only.                                                                  |
| Who is on the allowed list at the start?                        | Start with a short list, as the dsh philosophy tells.                                                                                           |
| The orchestrator, or one model call for each Eval?              | The orchestrator remembers across conversations. Where conversations must not touch each other, use `model` ([006](006-routing.md), section 2). |

## 5 How haumea got here

The first steps, for a reader of old notes that use their numbers:

| Step | Contents                                                           | State                                                                  |
| ---- | ------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| 1    | LiteLLM through `@effect/ai-openai-compat`                         | Done                                                                   |
| 2    | The agent loop, an Effect port of the pi loop                      | Done                                                                   |
| 3    | The Toolbox on Effect's `McpClient`                                | Done                                                                   |
| 4    | The SQLite state                                                   | Done                                                                   |
| 5    | The documents                                                      | Done                                                                   |
| 6    | Tests against real servers                                         | GitHub done. The rest: section 3.1                                     |
| 7    | Eval batching                                                      | Done                                                                   |
| 8    | The long-lived orchestrator                                        | Done. The rest: section 3.2                                            |
| 9    | Hand-backs                                                         | Done                                                                   |
| 10   | Context follows                                                    | Done                                                                   |
| 11   | Operations: Policy changes at run time, a status view, span export | Done, as the dashboard and `observability.otlp`. The rest: section 3.5 |
| 12   | More Source kinds                                                  | `github` done. The rest: section 3.3                                   |
| 13   | A workspace for code work                                          | Section 3.4                                                            |

## 6 Differences from dsh-superagent

haumea keeps the domain model of dsh-superagent (its `docs/001-domain.md`). The agent loop and the durable state
follow the design of pi (`pi-agent-core`, `pi-durable`). This table is for a reader who knows dsh-superagent. The
other documents name a dsh part in brackets where a part of haumea has the same job.

| Part                                      | dsh-superagent                                                                                     | haumea                                                                                                                                                                         |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sources                                   | GitHub, Feishu                                                                                     | Microsoft Teams, GitHub, Datadog, a generic webhook (for Jenkins and others), and the console of the dashboard. Other providers are plugins. Jira is a tool, not a Source.     |
| Executor                                  | A DeepSeek Harness Session and a directory for each Ticket                                         | An Effect agent loop for each Ticket, with MCP tools and a Journal                                                                                                             |
| Assessment                                | A long-lived main Session                                                                          | The orchestrator: one agent that runs all the time ([006 Evals and routing](006-routing.md), section 2). One model call for each Eval is the other choice.                     |
| Tool control                              | Blocked commands, and prompt text                                                                  | Tool tiers in the Policy, and Approvals                                                                                                                                        |
| Runtime                                   | Cordis, synchronous SQLite                                                                         | Effect services and layers                                                                                                                                                     |
| Panel                                     | A web panel                                                                                        | The operator's dashboard, on the loopback address ([010 The operator's dashboard](010-dashboard.md)). The Policy is changed there.                                             |
| Ended Tickets                             | Keep their Subscriptions; a person's message resumes one at once, without an Eval                  | Leave their Threads; a message there goes to an Eval, which may `attach` it to reopen the Ticket                                                                               |
| A `ready` Ticket with a bound Thread      | Only Threads a Source binds (a pull request) keep it open, until the Source says they closed       | The same (`bindThread`, `threadClosed`, `followsDone`); a watch keeps it open too                                                                                              |
| Verifying, evidence, watches, self-repair | None (a recovery note after a crash)                                                               | haumea's own, after a fork of dsh-superagent and Claude Code's Monitor                                                                                                         |
| Schedules                                 | None (a condition that needs waiting is a Source)                                                  | Config schedules are such a Source; a person may also set one in chat                                                                                                          |
| The team's procedures                     | Skills: versioned markdown the worker reads; a full shell, held back by time limits and PATH shims | Stored scripts: reviewed JavaScript the agent runs by name under the Policy (`haumea_run_script`), and `haumea_code` for its own multi-step work; skills as guidance; no shell |
