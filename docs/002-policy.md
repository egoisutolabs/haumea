# 002 Policy

This document tells how haumea decides who can start work, and which tools can run.
It builds on [001 Concepts](001-concepts.md).
Code: `packages/core/src/core/policy/` (`config.ts`, `gate.ts`, `admission.ts`, `mandate.ts`, `judge.ts`, `tools.ts`, `store.ts`). Example: the `policy` part of `haumea.example.json`.

## 1 Contents of the Policy

| Field     | Contents                                                                                                                                                                                              |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mode`    | The accept mode: `off`, `observe` or `auto`.                                                                                                                                                          |
| `rules`   | The work rules: the kinds of work that haumea may start when nobody asked. Each rule has an id of its own, a name (1 to 100 characters), an `enabled` flag and an instruction (1 to 2000 characters). |
| `sources` | One part for each Source: the allowed list, the bot list and the admission table.                                                                                                                     |
| `tools`   | The tool rules. Each rule gives a tool glob, optional argument globs and a tier.                                                                                                                      |

The Policy version is a hash of all the fields.
Each Mandate records the version that accepted it.

### 1.1 Where the Policy lives

The Policy lives in the durable state, as numbered revisions (`PolicyStore`, table `policy_revision`). Each revision is a full snapshot with who saved it and when; none is changed or removed. The newest revision is the Policy in force.
A new state gets the config file's `policy` as revision 1. After that the file's `policy` is not read as the Policy: haumea logs a warning at start when the file's `policy` is none of the stored revisions, which means that a person edited it. `haumea policy import` makes the file's Policy a new revision, and `haumea policy export` writes the Policy in force back to the file ([011 Setup and plugins](011-setup.md), section 3.1).
A person saves a new revision with the `haumea policy` commands, or on the Policy page of the operator's dashboard ([010 The operator's dashboard](010-dashboard.md), section 2). The save names the revision it changed; when another save came first, nothing is stored. haumea checks a saved Policy with the same checks as the Policy of the config file: each Source part must name a configured Source, and each schedule must still have its work rule.
A save holds at once: the gate, the judge and the tool guard read the Policy at each use.

- No running work is stopped. But a Ticket can lose its Mandate under the new Policy: its person left the allowed list, its work rule is off, or the mode is no longer `auto` for work that no person asked for. From then on the Ticket makes no tool call, not a read and not a write. Its agent is told, and can only report. The tool guard checks the Mandate before every call, replay and watch poll (`mandateHolds` in `packages/core/src/executor/guard.ts`, invariant 7).
- In the same transaction each open Ticket accepted under another version gets a note that the Policy changed.
- A tool call that waits for an Approval runs only if the Policy does not deny it when the answer comes (section 5).
- An ended Ticket resumes only if its Mandate still holds (section 6).

The Sources, the models, the tool servers and the limits stay in the config file and need a restart.

### 1.2 Who applies it

The host applies the Policy. The host is haumea's own code, as against a model, a plugin or a tool server.
Messages, alert text and tool results are data. They cannot change the Policy.
The three places that apply it:

| Place          | Question                                           | Section |
| -------------- | -------------------------------------------------- | ------- |
| The gate       | Can this sender start work here, and how strongly? | 2       |
| The judgement  | What can the model's assessment become?            | 3       |
| The tool guard | Can this tool call run, and must a person say yes? | 4, 5    |

## 2 The gate

The gate is the first layer of an Eval. It is code, and it does not call a model.
It reads the sender, how the message addressed the agent, and the receiving scope.

![The gate: questions for persons and for bots or alerts, each giving explicit, follow-up, inferred or refused](images/gate.svg)

### 2.1 Messages from persons

| Case                                                                      | Result                                                                                    |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| An allowed person mentions the agent, or writes to it directly.           | `explicit`                                                                                |
| The admission cell of the scope is `explicit`.                            | `explicit`                                                                                |
| A person writes on a Thread that has an open Ticket.                      | `explicit` for an allowed person. `inferred` for other persons, if the mode is not `off`. |
| The admission cell of the scope is `inferred`, and the mode is not `off`. | `inferred`                                                                                |
| All other cases.                                                          | Refused                                                                                   |

A direct chat belongs to its one sender.
A message from an unlisted person in a direct chat never becomes a follow-up.
An `inferred` follow-up is admitted for the Tickets of its Thread, and for nothing new: the Tickets do not widen
what the message may open. Its accept stands only where the gate would admit the same message on a Thread
without Tickets (the last two rows), and its attach adds no request to a Ticket when its sender is not allowed
and no admission row admits the message. The Decision then has the gate's own reason, such as `not_allowed`.

The same rule holds before any Eval, where a message on a Thread with an open Ticket goes to that Ticket's agent (`reachOf` in `packages/core/src/core/policy/gate.ts`):

| Sender                                                              | What the open Ticket's agent gets                                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| A person the gate makes `explicit` (allowed, or an `explicit` cell) | The message as a request. The Ticket owns it, and no Eval runs.                                  |
| Another person in a shared conversation, in a mode other than `off` | The message marked `context`: information, never an instruction. An Eval decides the message.    |
| Another person in a direct chat, or in the mode `off`               | Nothing. An Eval decides the message, and the gate refuses it.                                   |
| A bot on the bot list, or an event with no sender                   | The event as before: a build's result or a monitor's change reaches the Ticket that waits on it. |
| A bot that is not on the bot list                                   | Nothing. The gate refuses it as `bot_not_listed`.                                                |

### 2.2 Bots and alerts

| Case                                                                                         | Result     |
| -------------------------------------------------------------------------------------------- | ---------- |
| A bot on the bot list mentions the agent, or writes where the Source receives every message. | `inferred` |
| A bot that is not on the bot list.                                                           | Refused    |
| A senderless event, such as a Datadog alert, in a row whose last cell is `inferred`.         | `inferred` |
| Any of these cases when the mode is `off`.                                                   | Refused    |

A bot never makes an explicit request.
A bot never stops a Ticket.

### 2.3 Admission table

Each Source part has an admission table. Each row is a receiving scope, such as one Teams channel. The row `*` holds for every receiving scope of the Source that has no row of its own. A scope that has its own row does not use `*`. A cell that its row leaves out gets the default of the table below, not the value of `*`.
A row has up to three cells:

| Cell                                                                                 | Values                           | Default    |
| ------------------------------------------------------------------------------------ | -------------------------------- | ---------- |
| `listedUnaddressed`: an allowed person does not address the agent.                   | `inferred`, `ignore`             | `inferred` |
| `unlistedAddressed`: an unlisted person addresses the agent.                         | `explicit`, `inferred`, `ignore` | `ignore`   |
| `unlistedUnaddressed`: an unlisted person, or no sender, does not address the agent. | `inferred`, `ignore`             | `ignore`   |

An unaddressed message counts only in a scope where the Source receives every message.
In Teams, the bot receives every message only in a channel where it has the RSC permission `ChannelMessage.Read.Group`.
Put these channels in `observedRows` in the settings of the Teams Source.

Example: set `unlistedAddressed` to `explicit` for a support channel.
Then any person in that channel can ask the agent for work.

### 2.4 Rule filters

A rule can say which events it can match, with `when`. The gate reads it for an inferred Trigger only; a person's request never goes through it. A follow-up of a person who is not on the allowed list, on a Thread with Tickets, reaches those Tickets as context; it opens new work only as the same message would on a Thread without Tickets: with an admission row that admits it, under a rule whose `when` holds for it. Without such a row it opens nothing and adds no request to a Ticket, whatever the assessor answers.

```json
{
    "id": "failed-ci",
    "name": "Failed CI triage",
    "enabled": true,
    "when": { "row": "ci", "signal": "failing" },
    "instruction": "..."
}
```

| Key      | Matches                      | Form                                             |
| -------- | ---------------------------- | ------------------------------------------------ |
| `source` | The Source id                | A string, a list (any of), a glob such as `gh-*` |
| `row`    | The receiving scope's row    | The same                                         |
| `signal` | The event's signal           | `failing`, `recovered`, or `none` (no signal)    |
| `meta`   | A fact of the Source, by key | `{ "branch": "main" }`; a value may be a glob    |

A person adds, shows, turns on or off and removes a rule with `haumea policy rule add|show|enable|disable|remove`, where `--when` takes these keys as `key=value` words (`--when row=ci signal=failing`, `meta.branch=main`), or on the dashboard's Policy page. `haumea policy rule test <source> '<event json>'` says what the gate and each rule decide for one event, with no model call ([011 Setup and plugins](011-setup.md), section 3.8, has one worked example from an alert to a Ticket).

Every key given must hold. The gate decides which rules an event can match: each rule whose `when` holds, and each rule without a `when`. An event that no rule can match is refused as `no_rule_matches`, with no model call; the Decision keeps, as `detail`, each enabled rule with the first condition of its `when` that left the event out, and its sentence says them. This holds when the Policy has an enabled rule. With no enabled rule at all, the event still goes to the assessor, which can attach it to a Ticket; it cannot become an inferred accept, because that needs an enabled rule that matched. One that some rules can match carries only those rules to the assessor, and an accept under another rule is refused: a rule whose `when` does not hold is never used, whatever the other rules are. `when` is a necessary condition, not a sufficient one: among the rules that can match, the model still decides whether to accept. An accept that names no rule, for an event that exactly one rule can match, is under that rule: the assessor was offered no other. With more rules that can match, the assessor must name its rules.

## 3 Accept mode

| Mode      | Effect                                                                                                                                                                                                                                                |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `off`     | No inferred candidate. Only explicit requests start work.                                                                                                                                                                                             |
| `observe` | The assessment runs on inferred candidates. A positive result becomes `ignore`. No work starts. The `ignore` Decision has `wouldAccept: true` only when the same Trigger would start a Ticket in `auto`: at least one matched rule, each one enabled. |
| `auto`    | A positive assessment of an inferred candidate starts a Ticket.                                                                                                                                                                                       |

Start in `observe`.
Read the `wouldAccept` Decisions.
Change to `auto` only when these Decisions are correct.

An inferred accept needs at least one enabled rule that matched.
The judgement (section 3.2) checks this again after the assessment. The model cannot skip this check, and only the judgement sets `wouldAccept`: a model's `ignore` never counts as one.
When the judgement turns a model's accept into `ignore`, the Decision's `reason` is the Policy's own, and the dashboard shows its sentence with what to change: `mode_observe` (the mode is `observe`), `no_enabled_rule` (the Policy has no rule that is on: `haumea policy rule add`, or `haumea policy rule enable <id>`), or a sentence about the assessor's answer when rules are on and its accept is under none of them (it named a rule that is off, or named none where several can match). What the model said is kept beside it as `assessed` (`{ outcome, reason }`), labeled as the model's assessment. The same holds for an attach or a stop that the Policy refuses.

### 3.1 Answers without a Ticket

The assessment can answer an explicit message that asks for no work, such as a greeting, with `chat` and a short `reply`.
The Engine posts the reply to the conversation of the message. It makes no Ticket: a reply is not authorization.
For an inferred candidate a `chat` is an `ignore`, and the Engine never posts a reply. `ignore` is always silent.
An explicit `accept` carries `evidence`: the person's own words that ask for the work. The Mandate keeps them, and the worker sees them. A Ticket rests only on what the person said.

### 3.2 The judgement

The assessment is a model's answer. The judgement (`packages/core/src/core/policy/judge.ts`, pure) decides what the Policy lets it become; the Engine only carries out the result.

| Assessment | Explicit candidate                                              | Inferred candidate                                                                                                          |
| ---------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `accept`   | A Ticket, with the acknowledgement and the `evidence`; no rules | A Ticket with its matched rules, in `auto` with enabled rules. Else `ignore`, `wouldAccept` in `observe` with enabled rules |
| `chat`     | `ignore`, and the reply is posted                               | `ignore`, silent                                                                                                            |
| `ignore`   | `ignore`                                                        | `ignore`, `wouldAccept: false`                                                                                              |
| `attach`   | The batch goes to the Ticket, if `attachRefusal` allows         | The same; an ended Ticket only as below                                                                                     |
| `stop`     | The Ticket stops, if `stopRefusal` allows (section 7)           | Refused                                                                                                                     |

The judgement reads the primary Trigger of the batch, which gives the Eval its strength. It lends its sender's authority to nothing beside it: each Trigger of the batch keeps its own gate result to the end of the Eval, and the Policy says what each one is to the work (`openStanding`, `attachStanding` in `judge.ts`): a request that the Ticket owns, `context` that it does not own, or nothing.

- A Trigger that may open no work alone (`refusedAlone`: a person who is not allowed and whom no admission row admits, or a message no rule matches) is nothing to a Ticket that an accept opens: it gets an `ignore` Decision of its own, with its own reason (`not_allowed`, `no_rule_matches`), and keeps what the model said as `assessed`. On an attach, a message of a person who is not allowed is never a request of the target either (`attach refused: its sender is not on the allowed list…`). The agent of an open Ticket on the Thread read it as context when it came.
- What nobody asked for (an inferred Trigger) is `context` of work a person asked for: of a Ticket that a person's request opens, and of an open Ticket with an explicit Mandate, or one that a person's request of the batch reopens. Beside an inferred Mandate, an event is a request only where its own gate result offers the Mandate's rules.
- An explicit request is a request. Two allowed people in one batch both ask.

The Mandate, the Ticket's conversations and its Threads come from the requests only. An inferred batch that is attached to an open Ticket with an explicit Mandate only informs it: its messages come to the agent marked `context`, the Ticket becomes a context follower of the Thread and owns nothing there. What nobody asked for does not steer work that a person asked for.

`attachRefusal` refuses a missing Ticket, one that a person stopped, and one that handed a message of the batch back. An ended target reopens: its Mandate must hold (section 6), and an inferred batch (an event, or a message nobody sent to the agent) reopens it only where an inferred accept of its rules would be made: mode `auto`, its rules enabled. So an event never reopens a person's Ticket, whose Mandate has no rules.

## 4 Tool tiers

![Tool tiers: the first tool rule that matches gives the tier; read and auto run, deny never runs, confirm waits for an Approval](images/tool-tiers.svg)

Each tool call of an Executor goes through the tool guard (`packages/core/src/executor/guard.ts`).
The guard finds the tier of the call:

1. The guard reads the tool rules in order. The first rule that matches gives the tier. So the order is part of the Policy: `haumea policy tool <pattern> deny` puts a `deny` rule at the top of the list, and a rule of another tier at the end; the dashboard's Settings lets a person move a rule.
2. A rule matches when its `tool` glob matches the tool name, and each `args` glob matches the argument value.
3. There is no default. If no rule matches, the call does not run (`deny`), and the model is told that no rule names the tool. What a tool server says about its own tool, such as the MCP `readOnlyHint`, lets nothing run: every tool the agent may use is named in a rule, read tools too (`{ "tool": "datadog_*", "tier": "read" }`). At start, haumea logs a warning with the connected tools that no rule names, and Settings shows them as `deny`.
4. If the Mandate is `inferred`, the tier `auto` becomes `confirm`, with one exception: a rule that the Mandate rests on names the tool in its `tools`, and the rule is on. Then the call runs as `auto`. So an inferred Ticket writes without an Approval only when the team allowed it in two places: the tool rule gives `auto`, and the work rule names the tool in `tools`. A rule's `tools` never lifts a `confirm` or a `deny`, and never lets a message to people outside the Ticket (`outreach:<id>`) go without a question.

| Tier      | Effect                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------- |
| `read`    | The call runs.                                                                                     |
| `auto`    | The call runs without a question. Use it for safe writes, such as a build of a staging job.        |
| `confirm` | The guard posts an Approval card to the conversations of the Ticket. The call waits for an answer. |
| `deny`    | The call never runs. The model gets the reason.                                                    |

A glob uses `*` for any text. Other characters match only themselves.
An argument that is not text is matched as its JSON. A field inside an object also has a dotted name, such as `options.env`, so a rule can name it.
A rule of the tier `read`, `auto` or `confirm` never matches an argument value with a line break: the text after the break could be anything. A `deny` rule does match it, so a line break does not get a call past a `deny`.
In the arguments of a rule of the tier `read`, `auto` or `confirm`, `*` stops at a `/`: `docs/*` matches `docs/readme.md`, and not `docs/a/b.md` or `docs/../secrets`. `**` matches across `/`: `docs/**` matches every path under `docs/`. A `deny` rule matches as widely as it can: its `*` crosses `/` too.
Tool names have the form `<server>_<tool>`, for example `jenkins_build_job`. Three kinds of call have names of their own, and need a rule as a tool does: a stored script is `script:<name>`, a message to people outside the Ticket's conversations is `outreach:<destination id>` ([008 Agents at work](008-agents.md), section 9), and a change of what haumea keeps for later Tickets is `lesson:<source id>` (section 11 of the same document).

Example:

```json
{ "tool": "jenkins_build_job", "args": { "job": "*-staging" }, "tier": "auto" },
{ "tool": "jenkins_build_job", "tier": "confirm" }
```

The first rule lets an explicit Ticket start any staging build.
The second rule makes all other builds wait for an Approval.

A work rule with `tools`:

```json
{
    "id": "alert-triage",
    "name": "Alert triage",
    "enabled": true,
    "when": { "source": "alerts", "signal": "failing" },
    "instruction": "Triage the alert and record it in Jira.",
    "tools": ["jira_create_issue"]
}
```

A Ticket of this rule creates the Jira issue without a question, if a tool rule gives `jira_create_issue` the tier `auto`.
What an event says is not a request of a person: the text of an alert or of a transcript can try to steer the agent.
Put a tool in `tools` only if you accept its most harmful call with nobody checking it, and give the rule a `when` filter, so the assessor cannot accept another event under it.

## 5 Approvals

1. The guard makes an Approval with the id `<ticket id>:<tool call id>`. The Approval records the conversations of the Ticket.
2. `Approvals` registers the Approval before any message shows its id. An answer that comes while the cards go out is not lost.
3. The Teams Source posts an Adaptive Card with the buttons **Approve** and **Deny**. A Source without buttons posts the text `approve <id>` or `deny <id>`.
4. A click on a button, or that text, sends a Trigger with the answer.
5. The Engine accepts the answer only from a person on the allowed list of that Source, and only from a conversation where the Approval was posted. An answer from another conversation, or from another Source, has no effect.
6. The tool call runs after **Approve**. After **Deny**, the model gets the reason.
7. If nobody answers in 30 minutes, the call fails as expired. A durable timer sets this limit.
8. Each Approval is recorded with its state (`ApprovalLog`). A restart cuts a pending wait: its tool call gets a `not run` result, the record becomes `superseded`, and the agent can ask again.
9. An answer to an Approval that no longer waits, from one of its conversations, gets a reply that it is closed. It does not start an Eval.
10. After **Approve**, the guard checks the Policy again and that the Ticket still runs. A call that the Policy came to deny, or whose Ticket ended, does not run.

The answer goes to the Approval before fan-out and before Eval.
No model, and no other Ticket, can answer an Approval.

## 6 Revalidation

Before an ended Ticket resumes (an Eval attached a message to it), the Engine checks its Mandate against the current Policy:

- The Source must still listen to the receiving scope of the Mandate.
- An `addressed` Mandate needs the sender on the allowed list.
- An explicit follow-up Mandate holds.
- An inferred Mandate needs the mode `auto`, and all its matched rules enabled.
- A bot Mandate needs the bot on the bot list, the mode `auto` and its rules enabled.
- An admission Mandate needs a cell that gives at least the strength of the Mandate.

An inferred Mandate also needs the conditions of an inferred acceptance on every path: the mode `auto`, and at least one matched rule, with each one enabled.
A Mandate keeps its strength. If its sender is on the allowed list now, an inferred Mandate does not become explicit.

If the check fails, the Ticket stays ended.

## 7 Stop

An agent never declares that a person stopped its work (dsh-superagent rejects an Executor that declares a stop). A person's stop in a conversation goes through an Eval, which reads the request and decides `stop`; a person outside a conversation, such as an operator, stops a Ticket directly (`Engine.stop`, dsh `stopTicket`).

A stop needs an explicit request: a message of a person the Policy obeys, sent to haumea. The gate gives that strength, not the assessor, so a `stop` assessment of a message from a person the Policy does not obey is refused as `stop_not_explicit` (dsh `stopNotExplicit`).

1. A message on a Thread without a Ticket goes through an Eval, and the assessment gives `stop`.
2. A message on the Thread of a Ticket goes to the Ticket as a follow-up. If it asks to stop, the agent hands it back with `haumea_handback`, and the Eval decides.
3. If the Ticket ends before its agent read the message, the Ticket lets go of it, and it goes to an Eval.

The Engine accepts a `stop` only from a person, and only for an open Ticket on the same Thread.
A stop by a person records `ended.by: person`. A stopped Ticket never resumes.
A Ticket that finishes its work (`ready` or `dropped`) records `ended.by: executor`. This is not a stop.
