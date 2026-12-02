<!-- Owns the names of code concepts and their boundaries. -->

# Glossary

The words of haumea, in one place. [docs/001-concepts.md](docs/001-concepts.md) introduces the domain words
with one request from start to end; this file has each of them in one line, and adds the words that name parts
of the code and the rules they hold. One word means one thing: where a word has a near neighbour, the entry
says which is which, and _Avoid_ names the words that the documents do not use for it.

## Domain words

**Source**: one connected place that requests and events come from, and that answers go to, such as one Teams bot or one webhook. A Source is an **instance** of a **Source kind** (`teams`, `github`, `datadog`, `webhook`, `console`, or a kind of a plugin); the config gives each instance an id. _Avoid_: provider (the outside system, such as Slack), connector, integration.

**Trigger**: one stored event of a Source. It does not change, and it is stored once.

**Thread**: the Triggers of one conversation or object, in time order. **Channel**: the write side of a Thread.

**Inbox**: the port through which a Source hands a Trigger to the Engine (`Inbox.admit`, `packages/core/src/sources/inbox.ts`). The Source answers its sender only after the Inbox stored the Trigger. Not the store of a Ticket's Inputs, which is part of the **Journal** (its table has the name `inbox`).

**Engine**: the one writer of the domain state: Triggers, Threads, Tickets and Decisions (`packages/core/src/core/engine.ts`). Each command is one transaction. _Avoid_: core (the directory), controller.

**Policy**: the team's rules: the accept mode, the work rules, the part of each Source (allowed list, bots list, admission table) and the tool rules ([docs/002-policy.md](docs/002-policy.md)).

**Work rule**: one entry of the Policy's `rules`: a kind of work that haumea may start when nobody asked, with an instruction and an optional **rule filter** (`when`). In [002](docs/002-policy.md), "rule" alone means a work rule. _Avoid_: rule of the team, trigger rule.

**Tool rule**: one entry of the Policy's `tools`: a pattern of tool names, optional argument patterns, and a **tier**. The first tool rule that matches a call decides. Always written with "tool". _Avoid_: permission, allow rule.

**Admission table**, **admission row**: the part of a Source's Policy that says what a message counts as when its sender is not on the allowed list or did not address haumea. One row is one **receiving scope**. _Avoid_: admission rule.

**Receiving scope**: the place of a Source where a Trigger was received, such as one Teams channel or `direct`; the key of an admission row. Not the **scope** of a Mandate, which is the text that says what the work covers. _Avoid_: place.

**Eval**: the judgement of one Trigger, in two layers: the gate, then the assessment.

**Gate**: the first layer of an Eval: code that reads the Policy and says whether a sender can start work here, and how strongly (`packages/core/src/core/policy/gate.ts`). It calls no model. Not the **call gate** of a tool call.

**Assessment**: a model's answer about a candidate: accept, attach, chat, ignore or stop. **Assessor**: what makes it: by default the **orchestrator**, one long-lived agent that remembers earlier candidates; or one model call for each Eval (`assessment.implementation`). The documents for an operator also say "the model that judges". _Avoid_: judge for the model (the judgement is code).

**Decision**: the recorded result of an Eval: `accept`, `attach`, `ignore` (a `chat` is an `ignore` with a short reply), `stop` or `unavailable`.

**Ticket**: one unit of authorized work. **Assignment**: one attempt to do it.

**Mandate**: the authority of a Ticket: its sender, its **basis**, its strength (`explicit` or `inferred`), its scope and its work rules. **Mandate basis**: how the gate admitted the Trigger that the Mandate rests on: `addressed` (an allowed person mentioned haumea or wrote to it directly), `followup` (a person wrote on a Thread with an open Ticket), `admission` (a cell of the admission table), or `bot` (a listed bot). Revalidation reads it.

**Input**: one message or event that a Ticket's agent must read: the first request, a later message on its Thread, the end of a watch. The Journal keeps each Input for its Ticket until the agent takes it.

**Journal**: the durable record of an agent's work (`packages/core/src/agent/journal.ts`): the transcript, the intent and outcome of each tool call, and the Inputs of each Ticket. _Avoid_: log (what haumea prints), history (what the dashboard shows of a Ticket).

**Effect** (lower case in the documents: an effect): a step that the Engine owes after a commit, stored in the same transaction, such as a launch, a delivery or a reply (`packages/core/src/core/effects.ts`). An **external effect** is a change that a tool call makes in another system. Effect with a capital letter is the library.

**Executor**: the part that does the work of a Ticket: one agent loop for each Ticket. **Worker**: the agent of a Ticket, and the model of that role (`models.worker`). _Avoid_: session and run for the agent (a session is the agent's loop in memory; a run is one Assignment's work).

**Host**: haumea's own code, as against a model, a plugin or a tool server: "the host checks", "a host tool". _Avoid_: runtime (the background work), core.

**Tool guard**: the check that every tool call of an agent passes (`packages/core/src/executor/guard.ts`): the Mandate still holds, the tool rules give a tier, and a `confirm` call has its Approval. _Avoid_: Policy guard, permission check.

**Report**: the state that an agent gives for its Ticket (`progress`, `waiting`, `ready`, `blocked`, `failed`). The text of a `ready` Report is the **result** that a person reads. _Avoid_: answer and reply for a Report (a reply is what a `chat` Decision posts).

**Hand-back**: an agent gives back a message that is not its Ticket's business (`haumea_handback`); the message gets an Eval of its own. Written "hand-back"; the tool has the name `haumea_handback`. See **Release**.

**Operator**: the person who looks after a haumea: who can write its home directory and reach its dashboard. On the console Source the operator has the id `operator`.

**Home directory**: the one directory of a team's setup: the config, the secrets, the state and the plugins (`~/.config/haumea`, or `HAUMEA_HOME`). _Avoid_: setup directory, config directory.

**Tool server**: an MCP server whose tools the agents can call under tool rules. The documents say "tool server"; "MCP" names the protocol.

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

**Ownership**: the module that decides who holds a message (`packages/core/src/core/ownership.ts`), from the `Disposition` record. Pure steps; the Engine keeps the transaction and the Eval queue (invariant 1). _Avoid_: routing table.

**Owner**: a Ticket that took a message: from the batch that opened it, as a follow-up while it was open, or by an `attach`.

**Release**: a message leaving an owner, once, with a reason: the agent's hand-back, a dropped Thread, or **let go** when the Ticket ends before its agent read it.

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

**Runtime**: the background work of haumea (`packages/core/src/app/runtime.ts`): the restart rule, then the self-repair pass and the stall watch each minute; the timer runner; the effect runner; the Eval loop. `haumea serve` (`apps/cli/src/serve.ts`), `haumea ask` and the execution tests run the same one; only the adapters differ. _Avoid_: pumps, workers.

**Handler set**: the handlers of the timer kinds and effect kinds that one module owns (`packages/core/src/core/handlers.ts`), published by that module, such as `engineHandlers` and `outboxHandlers`; [007](docs/007-execution.md), section 8.4, lists the eight sets. The runtime joins them; a kind that two modules claim stops the start.

**Host tool**: a tool of a Ticket's agent that the host serves itself, such as `haumea_report`, `haumea_thread`, `haumea_handback` and `haumea_watch`. It passes no tool guard, writes no intent, and is never evidence; what a host tool makes run, such as a call inside a script, is checked where it runs. _Avoid_: internal tool.

**Helper**: a second agent loop that a Ticket's agent starts with `haumea_delegate` for one bounded piece of reading (`packages/core/src/executor/delegate.ts`). It has the session's non-host tools, narrowed by its kind when named, a history of its own and no host tool; it ends with its findings. _Avoid_: sub-agent, child, worker.

**Plugin**: a module of a team's setup, or a package, whose default export answers what it adds to haumea: Source kinds, tools, hooks, commands, notes, skills, helper kinds, model endpoints and dashboard views ([012](docs/012-plugins.md), [014](docs/014-plugin-reference.md)). It is the operator's code and runs in haumea's process. _Avoid_: extension, add-on.

**Skill**: named guidance that the worker reads with `haumea_skill`, without gaining any permission; _Avoid_: tool, Policy rule.

**Helper agent kind**: a named prompt and optional tool patterns that narrow a helper's existing tools while keeping the parent's authority checks; _Avoid_: role, independent worker.

**Panel**: a plugin's display-only dashboard card made of blocks: checked text, rows, tables, meters and links, and a `frame`, which runs the plugin's own HTML document in a sandboxed frame; _Avoid_: widget script, browser plugin.

**Reconcile**: read the provider's record for the original call id to establish a lost write outcome without repeating the write; _Avoid_: retry, replay.

**Trust lock**: the `plugins.lock.json` record of reviewed plugin bytes checked before required-mode imports, without covering external dependencies or isolating code; _Avoid_: sandbox, signature.

**Activity feed**: the best-effort stream of stored Decisions, Reports, Tickets that open or end, Approvals and calls with an unknown outcome, delivered to plugin hooks during one serving lifetime; _Avoid_: durable subscription, Activities.

**Plugin tool**: a tool that a plugin gives to the agents. It is in the Toolbox next to the tools of the tool servers, so every call passes the tool guard; it is not a host tool, and its name cannot start with `haumea_`.

**Hook**: a plugin callback. `toolCall` can refuse a guarded call or require confirmation; it cannot grant permission. A failure refuses the call. `toolResult` observes its result. `activity` observes the entries of the activity feed. _Avoid_: middleware, interceptor.

**Plugin settings**: the `pluginSettings` config map, keyed by plugin name. `haumea.configure` decodes one entry before it builds the plugin parts. The host resolves `env:` references first.

**Plugin notes**: facts a plugin adds to the worker prompt, under its name. They are claims to check, give no permission, and must contain no secrets. Each plugin can add at most 2000 characters.

**Plugin lifetime**: the time of one serving process, in which the plugin's scope is open: its `layer` is built, then its `start` runs, and at shutdown the finalizers run, the last one first. A Layer or a start has a 30-second deadline; a finalizer has five seconds. Listing a plugin builds nothing ([014](docs/014-plugin-reference.md), section 16.3).

**Tool reconciliation**: a tool's read of a write whose outcome was lost. `reconcile(args)` returns an Effect that looks up the original call id (the service `ToolCall`) and succeeds with `done`, `not done`, or `undefined`. It must not repeat the write. The host checks current authority, asks the hooks with the purpose `reconcile` (a refusal stops the lookup; a request for confirmation does not, because nothing is written), and records the result before it repairs the transcript ([014](docs/014-plugin-reference.md), section 9).

**Call recovery**: what the host does with a **cut call**, a tool call that a restart or a stop left without a result (`packages/core/src/executor/reconcile.ts`). The rule is the pure function `recoveryOf`: use the saved outcome, the call never ran, replay a read, ask the tool (reconcile), or record the call as uncertain for a person. _Avoid_: reconciler (reconcile is only the tool's read), repair (the self-repair pass).

**Tier**: what the Policy makes one tool call: `read`, `auto`, `confirm` or `deny` (`packages/core/src/core/policy/tools.ts`). A call that no tool rule names is `deny`.

**Call permission**: the host's answer to "may this call run": allowed or not, with the reason the agent reads (`CallPermission`; the tool guard's is `GuardPermission`, with the tier). For a session's call it is three checks in order: the run still owns the Ticket, no call gate objects, the tool guard allows it (`packages/core/src/executor/call-permission.ts`). _Avoid_: verdict.

**Call gate**: the port through which checks that are not the Policy's reach a guarded tool call (`CallGates`, `ToolGates`, `packages/core/src/executor/tool/gates.ts`). The plugins' hooks are behind it. A call gate can never allow a call. Not the **gate** of an Eval. _Avoid_: middleware.

**Objection**: what a call gate says against a call: `Refuse` (it does not run) or `Confirm` (a person must approve it first) (`GateObjection`). No objection is not a permission: the tool guard still decides. _Avoid_: word, verdict.

**Work**: what a function of a plugin gives back once haumea bound it to its plugin: an Effect that needs no service and fails only with a `PluginFailure` (`Work`, `packages/core/src/plugins/work.ts`). An author's function returns an Effect with its own requirements and failures; the plugin host turns it into work. A function that returns a plain value or a promise is refused (`NotAnEffect`). _Avoid_: answer (the old name, when a function could also give a value or a promise), settle.

**Declared part**: a part as its author wrote it with a constructor of the `haumea` object (`haumea.tool`, `haumea.hooks`, `haumea.command`, `haumea.model`, `haumea.source`; `packages/core/src/plugins/declared/`): data, and functions that return Effects with requirements, typed failures and interruption. It is bound to its plugin's host when the plugin loads, and gets no authority from it. There is one form of a plugin since 2026-12-01. _Avoid_: Effect part, plain part, native part.

**Plugin host**: the place one plugin's parts run in (`packages/core/src/plugins/declared/host.ts`): it holds the plugin's Layer, and runs each part in the host's fiber with a **confined** context, a scope of its own and a span. Not the **Host**, which is haumea's own code.

**Confined**: of a plugin's Effect, run with a context that holds only what a plugin may have: its own services, its data and settings, an HTTP client, and the host's clock, log and tracer. The Engine, the Store and the Policy are not in it. _Avoid_: sandboxed (a plugin is not in a sandbox).

**Hosted**: of a plugin's work, run by the plugin host in the host's own fiber with the confined context, so that a deadline and a stop interrupt it (`hostWork`, `packages/core/src/plugins/work.ts`).

**Handed**: of a secret, given by the host to one party: a plugin gets the `env:` values of its own settings and of its Sources' settings (`packages/core/src/plugins/redact/handed.ts`). The host removes a secret only from what the party it handed that secret to gives back. _Avoid_: held (the Executor port's `holds` is about pending work).

**Activity entry**: one item of the activity feed: a stored Decision, a Report, a Ticket that opened or ended, an Approval, or a call with an unknown outcome (`ActivityEntry`). Not an **Activity**, which is the stall watch's view of one live session.

**Inner call**: a tool call that a host tool makes for the agent: a script's `tools.<name>()` or a helper's call (`packages/core/src/executor/inner-calls.ts`). It takes the path of a top-level call (the guard, the Journal's intent and outcome) with the id `<ticket>/<outer call>:<n>`, and is evidence.

**Lesson**: one fact that haumea keeps from a Ticket for the Tickets after it (`packages/core/src/core/lessons.ts`). A claim with its origin, never an instruction; only work a person asked for keeps one, under a `lesson:<source>` tool rule. _Avoid_: memory (the in-memory adapters, and the orchestrator's transcript), note (a person's note to a Ticket).

**Script**: a JavaScript program an agent writes for `haumea_code` (pi's code mode, `packages/core/src/executor/code/tool.ts`), run in a QuickJS sandbox; each `tools.<name>()` inside is a tool call with the agent's own authority, recorded with the id `<ticket>/<call>:<n>`. _Avoid_: code mode (the pi name, fine in comments), program.

**Service catalog**: the `services` of the config (`packages/core/src/app/catalog.ts`): for each service the team maintains, its repository, Datadog service, Jenkins jobs, owners and channel. The worker prompt lists it; the agent reads a service's code in its repository with the GitHub tools. _Avoid_: inventory, CMDB.

**Stored script**: a named script a person reviewed, in the config's `scripts.path` (`packages/core/src/executor/stored-scripts.ts`); an agent runs it by name with `haumea_run_script`, as the tool call `script:<name>` under the Policy, at the stored version only. _Avoid_: runbook (a procedure for people), macro.

**Rule filter**: the `when` of a rule (`packages/core/src/core/policy/gate.ts`): which events the rule can match, from the fields a Trigger carries (source, row, signal, meta). When the Policy has an enabled rule, the gate refuses an inferred event that no enabled rule can match (`no_rule_matches`) with no model call; with no enabled rule at all, the event still goes to the assessor, and the judge refuses an accept under a rule the event does not match. A person's request never goes through it. _Avoid_: trigger filter, condition.

**Engine part**: one of the five modules behind the Engine facade (`packages/core/src/core/engine/`): Replies, Tickets, Assignments, Evals, Intake, as in dsh-superagent. They share the base `part.ts` (the ports, `command`, `apply`). A caller gets a role (`EngineForSources`, `EngineForRuntime`, `EngineForExecutor`, `EngineForPeople`), not the Engine. _Avoid_: engine module, service.

**EngineCalls**: the port through which the host tools ask the Engine: `report`, `handback`, `unrelated`, `follow` (a context follow). The Engine is its production adapter (`EngineCalls.fromEngine`, each call uninterruptible); tests use a recorder (`packages/core/test/support/engine-calls.ts`). _Avoid_: requests, request queue.

**Watch**: a poll of a read-only tool that the host runs for a Ticket until a condition holds (`haumea_watch`, `Ticket.watches`, `packages/core/src/core/lifecycle/watches.ts`). It ends with one Input to the Ticket. No model runs while it waits. Not the stall watch (`packages/core/src/core/watch.ts`), which notices agents that make no progress. _Avoid_: monitor (the Claude Code name), poller.

**Schedule**: a cron in the config that makes a Trigger of the `schedule` Source for its own Thread (`schedule:<id>`), admitted by the Policy's admission table and accepted only under its one rule (`packages/core/src/core/schedules.ts`, `packages/core/src/app/schedules.ts`). A **chat schedule** is one a person asked for (`haumea_schedule`): each run is their request again, until they leave the allowed list (`packages/core/src/app/chat-schedules.ts`). _Avoid_: cron job, routine.

**Bound Thread**: a Thread that a Source bound to a Ticket, such as its pull request (in the code `Ticket.follows`, dsh `follows`): `own` when the Ticket opened it, and when and how it closed. A `ready` ends the Ticket only when its bound Threads are done (`followsDone`); the Source reports the close (`Engine.threadClosed`). _Avoid_: follow, following wait, subscription.

**Context follow**: a Ticket reads a related Thread for information only (`haumea_thread_follow`, the membership of a **context follower**). It gives no ownership, and it never keeps a Ticket open. The documents never write "follow" alone. _Avoid_: follow, subscription.

**Outbox**: the port where the Engine, the stall watch and the tool guard put a message for a conversation (`Outbox.send`). It stores the message in the caller's transaction and cannot fail; the `reply` effect sends it later through `Channels`, the Source senders. _Avoid_: channel write.

**Activities**: the live agent sessions of this process (`packages/core/src/executor/activity.ts`). The agent runtime tracks each session; the Executor port reads it for the stall watch. It is not durable.

**Timer pass**: one firing of the due timers (`fireDue`). The timer runner repeats it every second; tests call it through the harness (`fire`). A timer whose kind has no handler stays stored.
