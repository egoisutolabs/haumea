# Glossary

Terms of haumea's code and design. The domain words (Trigger, Thread, Ticket, Mandate, Eval, Assignment, Report) are defined in [docs/001-concepts.md](docs/001-concepts.md); this file adds the words that name parts of the code and the rules they hold. Architecture reviews use these names.

## Ticket lifecycle

**Ticket lifecycle**: the module that owns every change of a Ticket and its Assignments (`packages/core/src/core/lifecycle/`). Its steps are pure: a Ticket as read in a transaction goes in; a **refusal** or the new Ticket with its **follow-up work** comes out. The Engine keeps the transaction, saves the Ticket and does the work. _Avoid_: ticket service, state manager.

**Current Assignment**: the last Assignment of a Ticket. Only it can advance the work (invariant 4).

**Live Assignment**: the current Assignment of an open Ticket, pending or running. Which state an operation needs is part of its contract: a launch needs it live, a delivery and a worker's Report need it running.

**Refusal**: the named reason a lifecycle step did not apply: `gone` (no Ticket), `ended` (the Ticket ended), `not-current` (another attempt is current), `not-started` (still pending), `finished` (the Assignment ended, or it is past the state needed), `stale-wait` (the confirmation wait named is not the live one).

**Follow-up work**: what a lifecycle step owes the Ticket's execution, done in the same transaction: start, deliver or stop an Assignment; set or remove the confirmation timer. Messages to people are not follow-up work: they are the Engine's.

**Settled (Assignment)**: an Assignment whose latest Report is `waiting`, `ready`, `blocked` or `failed`, and that no Input reached after that Report. A restart keeps it.

**Overtaken**: an Assignment that an Input reached at or after its latest Report: it works again since then, so that Report no longer describes it.

**Wait (verifying)**: a `ready` result that waits for the event that confirms it. It belongs to the Assignment that set it; the **live wait** is one whose Assignment is current.

**Restart case**: what the restart rule decides for one open Ticket: `launch`, `deliver`, `keep`, `replace` or `none`.

**Repair finding**: work on an open Ticket that no record owns, as the self-repair pass sees it: `launch`, `delivery` or `run`.

## Message ownership

**Ownership**: the module that decides who holds a message (`packages/core/src/core/ownership/`), from the `Disposition` record. Pure steps; the Engine keeps the transaction and the Eval queue (invariant 1). _Avoid_: routing table, inbox.

**Owner**: a Ticket that took a message: from the batch that opened it, as a follow-up while it was open, or by an `attach`.

**Release**: a message leaving an owner, one time, with a reason: the agent's hand-back, a dropped Thread, or **let go** when the Ticket ends before its agent read it.

**Settled (message)**: of a released message, decided apart from the Ticket that released it. Only a `stop` Decision settles one; a settled message does not go to Eval again.

**Origin**: the message a Ticket was opened for. It never leaves its Ticket.

**Resolved**: a message whose owner ended after reading it. It keeps its owner.

**Resumes**: an ended Ticket starts a new Assignment because an Eval attached a message to it. No message resumes a Ticket by itself.

## Thread membership

**Membership**: which open Tickets are on a Thread, and how (`packages/core/src/core/membership.ts`). Pure steps change a Ticket's `threads` and the Thread's `members` together. _Avoid_: subscription.

**Participant**: an open Ticket that takes part in a Thread: it opened on it, or an Eval attached a message of it. It takes the Thread's messages as follow-ups and owns them.

**Context follower**: an open Ticket that follows a Thread only for information, such as the monitor of its alert. Its messages reach it marked as context, with no ownership.

**Ended (on a Thread)**: a participant that ended. The Thread remembers the last 5 for its Evals, which may reopen one by an attach.

## Eval judgement

**Judgement**: what the Policy lets an assessment become (`packages/core/src/core/policy/judge.ts`): open a Ticket under a Mandate, attach, stop, ignore (with `wouldAccept`), or reply. Pure; the Engine carries it out. _Avoid_: verdict (the model's answer is the **assessment**).

**Attach refusal**, **stop refusal**: why an attach or a stop may not apply to its target Ticket, from the records the Engine read in its transaction.

## Runtime wiring

**Runtime**: the background work of haumea (`packages/core/src/app/runtime.ts`): the restart rule, then the self-repair pass and the stall watch each minute; the timer runner; the effect runner; the Eval pump. `main.ts`, `pnpm ask` and the execution tests run the same one; only the adapters differ. _Avoid_: pumps, workers.

**Handler set**: the handlers of the timer kinds and effect kinds that one module owns (`packages/core/src/core/handlers.ts`), published by that module: `engineHandlers`, `approvalHandlers`, `outboxHandlers`, `noticeHandlers`, `executionHandlers`. The runtime joins them; a kind that two modules claim stops the start.

**Host tool**: a tool of a Ticket's agent that the host serves itself, such as `haumea_report`, `haumea_thread`, `haumea_handback` and `haumea_watch` (`HOST_TOOLS` in `packages/core/src/executor/host-tool.ts`; the list is in [docs/008-agents.md](docs/008-agents.md), section 2.4). It passes no tool guard, writes no intent, and is never evidence; what a host tool makes run, such as a call inside a script, is checked where it runs. _Avoid_: internal tool.

**Helper**: a second agent loop that a Ticket's agent starts with `haumea_delegate` for one bounded piece of reading (`packages/core/src/executor/delegate-tool.ts`). It has the MCP tools, a history of its own and no host tool; it ends with its findings. _Avoid_: sub-agent, child, worker.

**Inner call**: a tool call that a host tool makes for the agent: a script's `tools.<name>()` or a helper's call (`packages/core/src/executor/inner-calls.ts`). It takes the path of a top-level call (the guard, the Journal's intent and outcome) with the id `<ticket>/<outer call>:<n>`, and is evidence.

**Lesson**: one fact that haumea keeps from a Ticket for the Tickets after it (`packages/core/src/core/lessons.ts`). A claim with its origin, never an instruction; only work a person asked for keeps one, under a `lesson:<source>` tool rule. _Avoid_: memory (the in-memory adapters, and the orchestrator's transcript), note (a person's note to a Ticket).

**Script**: a JavaScript program an agent writes for `haumea_code` (pi's code mode, `packages/core/src/executor/code-tool.ts`), run in a QuickJS sandbox; each `tools.<name>()` inside is a tool call with the agent's own authority, recorded with the id `<ticket>/<call>:<n>`. _Avoid_: code mode (the pi name, fine in comments), program.

**Service catalog**: the `services` of the config (`packages/core/src/app/catalog.ts`): for each service the team maintains, its repository, Datadog service, Jenkins jobs, owners and channel. The worker prompt lists it; the agent reads a service's code in its repository with the GitHub tools. _Avoid_: inventory, CMDB.

**Stored script**: a named script a person reviewed, in the config's `scripts.path` (`packages/core/src/executor/stored-scripts.ts`); an agent runs it by name with `haumea_run_script`, as the tool call `script:<name>` under the Policy, at the stored version only. _Avoid_: runbook (a procedure for people), macro.

**Rule filter**: the `when` of a rule (`packages/core/src/core/policy/filters.ts`): which events the rule can match, from the fields a Trigger carries (source, row, signal, meta). When every enabled rule has one, the gate refuses an inferred event no rule can match (`no_rule_matches`) with no model call, and the judge refuses an accept under a rule the event does not match. A person's request never goes through it. _Avoid_: trigger filter, condition.

**Engine part**: one of the five modules behind the Engine facade (`packages/core/src/core/engine/`): Replies, Tickets, Assignments, Evals, Intake, as in dsh-superagent. They share the base `part.ts` (the ports, `command`, `apply`). A caller gets a role (`EngineForSources`, `EngineForRuntime`, `EngineForExecutor`, `EngineForPeople`), not the Engine. _Avoid_: engine module, service.

**EngineCalls**: the port through which the host tools ask the Engine: `report`, `handback`, `unrelated`, `follow`. The Engine is its production adapter (`EngineCalls.fromEngine`, each call uninterruptible); tests use a recorder (`packages/core/test/support/engine-calls.ts`). _Avoid_: requests, request queue.

**Watch**: a poll of a read-only tool that the host runs for a Ticket until a condition holds (`haumea_watch`, `Ticket.watches`, `packages/core/src/core/lifecycle/watches.ts`). It ends with one Input to the Ticket. No model runs while it waits. Not the stall watch (`packages/core/src/core/watch.ts`), which notices agents that make no progress. _Avoid_: monitor (the Claude Code name), poller.

**Schedule**: a cron in the config that makes a Trigger of the `schedule` Source for its own Thread (`schedule:<id>`), admitted by the Policy's admission table and accepted only under its one rule (`packages/core/src/core/schedules.ts`, `packages/core/src/app/schedules.ts`). A **chat schedule** is one a person asked for (`haumea_schedule`): each run is their request again, until they leave the allowed list (`packages/core/src/app/chat-schedules.ts`). _Avoid_: cron job, routine.

**Follow**: a Thread a Source bound to a Ticket, such as its pull request (`Ticket.follows`, dsh `follows`): `own` when the Ticket opened it, and when and how it closed. A `ready` ends the Ticket only once it is done with its follows (`followsDone`); the Source reports the close (`Engine.threadClosed`). A context follow (`haumea_thread_follow`) is not a Follow: it never keeps a Ticket open. _Avoid_: following wait, subscription.

**Outbox**: the port where the Engine, the stall watch and the tool guard put a message for a conversation (`Outbox.send`). It stores the message in the caller's transaction and cannot fail; the `reply` effect sends it later through `Channels`, the Source senders. _Avoid_: channel write.

**Activities**: the live agent sessions of this process (`packages/core/src/executor/activity.ts`). The agent runtime tracks each session; the Executor port reads it for the stall watch. It is not durable.

**Timer pass**: one firing of the due timers (`fireDue`). The timer runner repeats it every second; tests call it through the harness (`fire`). A timer whose kind has no handler stays stored.
