# 006 Evals and routing

This document tells how a Trigger that no Ticket owns gets its Decision, and how a message finds its Ticket:
Eval batching, the orchestrator, hand-backs and Thread membership.
It builds on [002 Policy](002-policy.md) and [003 Architecture](003-architecture.md).

## 1 Eval batching

![Eval batching on one Thread: messages that arrive during an Eval join the next batch](images/eval-batching.svg)

The Engine runs at most one Eval on a Thread at a time. `packages/core/src/core/batch.ts` holds the queue rules.

1. A Trigger that no Ticket owns goes to the end of the queue of its primary Thread.
2. If no Eval runs on the Thread, the Engine claims the whole queue as one batch, and starts the Eval.
3. A Trigger that arrives during an Eval waits in the queue. `Engine.receive` answers `queued`.
4. When the Eval ends, the Engine claims the next batch. When the queue is empty, it releases the Thread.
   The claim and the release are one store transaction, so no Trigger stays in the queue without an Eval.

In each batch:

- The gate checks each Trigger. A refused Trigger gets its own `ignore` Decision.
- A Trigger that a Ticket owns was accepted already: it is not assessed again, so a batch that is queued a second time opens no second Ticket. The fresh Triggers beside it keep their Eval.
- The primary Trigger gives the Eval its strength. The newest explicit Trigger wins, by the time of the event, not by the order of arrival. If no Trigger is explicit, the newest inferred one that may open work alone wins (a follow-up that the gate refuses alone, `refusedAlone`, does not), and else the newest one.
- The primary lends its strength to nothing beside it: each Trigger keeps its own gate result to the end of the Eval ([002 Policy](002-policy.md), section 3.2). A message of a person who is not allowed is never a request of a Ticket that the Eval opens or attaches to; it gets its own `ignore` Decision.
- The assessor gets the primary Trigger and the full batch. The Decision records all Trigger ids of the batch.
- An accepted Ticket starts with the messages of the batch that may reach it: the requests, and what it reads only as `context` (an event beside a person's request). It takes part in every Thread of its requests, answers in each of their conversations, and follows the Threads of its context for context.
- An accept needs a title, a scope and a reason with text; an assessment without one is not valid, and the model is asked again.
- A message that is assessed again keeps its earlier judgments in the Decision (`earlier`, the last 20). A message that an Eval holds now is not queued for a second one.
- While a Ticket waits for a person after a `blocked` or `failed` Report, an event, a bot's message or a context message does not wake its agent: it is kept (`held`) and goes with the person's next message, or with a retry.
- A person can remove any Ticket from any Thread, including the Thread that the Ticket opened on. A Ticket's agent cannot drop that Thread, or one that a Source bound to the Ticket. A Thread that a Source binds has at most one open Ticket that owns it; a second one is bound to it without owning it.

Limits:

| Event                                                                      | Effect                                                                                                                            |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| The assessment takes longer than `assessment.timeoutSeconds` (default 120) | The batch goes back to the front of the queue. After `MAX_EXPIRIES` (2) expiries in a row, the next expiry records `unavailable`. |
| The assessment fails                                                       | The Engine records `unavailable`.                                                                                                 |
| The Policy version changed during the Eval                                 | The Engine discards the result. The batch goes back to the queue. This does not count as an expiry.                               |
| The process stops during an Eval                                           | The Thread keeps the batch in `evaluating`. At start, `Engine.recover` puts it back in the queue and runs the Eval again.         |

## 2 Orchestrator

![The orchestrator: candidate cards, decisions, memory tools, notices and compaction](images/orchestrator.svg)

The orchestrator is one agent that runs all the time (`packages/core/src/orchestrator/orchestrator.ts`).
It is the default implementation of the `Assessor` port. `assessment.implementation: "model"` selects the stateless assessor.

1. The Engine gives a candidate to the orchestrator. The orchestrator makes a candidate card with a `card_id` and the `trigger_id`. Each assessment attempt has a new `card_id` (`<trigger id>#<attempt>`).
2. If the orchestrator is idle, the card starts a run. If a run is active, the card joins it at the next turn boundary.
3. The orchestrator calls `orchestrator_decide` one time for each card, with its `card_id`. The tool gives the decision to the waiting Eval of that attempt only. A decision for an attempt that expired, or that a newer attempt replaced, finds no card.
4. After a run, a card without a decision gets one reminder. After a second run without a decision, its Eval fails, and the Engine records `unavailable`.
5. The Engine checks each decision against the Policy, as for the stateless assessor. The Eval deadline also applies.

Tools of the orchestrator:

| Tool                   | Function                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `orchestrator_decide`  | Decide one card: `accept`, `attach`, `stop`, `ignore` or `chat`. The fields are the same as those of the stateless assessment. |
| `orchestrator_tickets` | The open Tickets and the recent ended Tickets, with their latest Reports.                                                      |
| `orchestrator_thread`  | The recent messages of one Thread, and the Decisions on them.                                                                  |

The orchestrator has no MCP tools. It has no tool that answers an Approval.

Memory:

- The transcript of the orchestrator is in the Journal, with the id `orchestrator`. A restart loads it. If a crash cut a tool round, each call without a result gets an `interrupted` result first.
- When a Ticket reports `ready`, `blocked`, `failed` or `dropped`, haumea gives the orchestrator a notice. A notice starts no run. During a run, the notice waits until the run ends.
- Before each run, the orchestrator compacts a long history. When the history has more than `assessment.maxMessages` (200) messages, the assessor model writes a summary of the old part. About `assessment.keepMessages` (40) of the newest messages stay as they are. The cut is always at a user message, so a tool call keeps its result.
- The Journal stores the summary and the kept messages as a checkpoint (migration `0003_transcript_checkpoint`). The raw transcript stays in the Journal.
- The one transcript is the design, and its cost: what people wrote in one conversation is in front of the orchestrator when it judges another. Each card quotes their text line by line, the summary is written as a record of claims and not as instructions, and the host checks every decision against the Policy again (`packages/core/src/core/policy/judge.ts`), so a card cannot give authority. It can still tilt a decision between accept and ignore. Where conversations must not touch each other, set `assessment.implementation` to `model`: one call for each candidate, with no memory.

## 3 Hand-backs

![Hand-backs: a Ticket gives back a message it owns; a fresh Eval routes it](images/handbacks.svg)

A message on a Thread goes to the open Tickets on the Thread, and takes no Eval when a participant owns it: a person's message, a bot's, or an event such as a CI run.
Which Tickets are on a Thread, and how, is Thread membership (`packages/core/src/core/membership.ts`, section 3.2).
These Tickets own the message. The `Disposition` record of the message stores its owners, its hand-backs and the Tickets that resolved it.
The rules are pure steps in `packages/core/src/core/ownership.ts` (terms in `GLOSSARY.md`); the Engine keeps the transaction and queues the Eval.

- A Ticket owns the requests of the batch that opened it, and the follow-ups that reach it while it is open. A message it got only as `context` is not its own.
- No message resumes an ended Ticket by itself. A message on its Thread goes to an Eval, which sees the Thread's ended Tickets and may `attach` the message to one: that reopens it. Thus a new request in a direct chat, which is one Thread for ever, opens a new Ticket.
- A message leaves a Ticket at most once (a hand-back, or let go when the Ticket ends unread). It goes to a fresh Eval when no Ticket owns it any more and no `stop` Decision settled it. Only a `stop` Decision settles a released message. An earlier `accept`, `attach` or `ignore` of the same message does not.
- The message a Ticket was opened for (`originTriggerId`) never leaves it: the Ticket's outcome answers it, and `resolve` records that. The agent reports `dropped` when that work is not its own.
- A resolved message stays owned by the Ticket that resolved it, so no Eval takes it again.

| Action                                        | Effect                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `haumea_handback(trigger_id, reason)`         | The Ticket gives back a message it owns, one time. When no Ticket owns the message, it goes to a fresh Eval. The card shows each hand-back with its reason.                                                                                                                                                                                     |
| `haumea_thread_unrelated(thread_key, reason)` | The Ticket drops an attached Thread, and hands back the messages it owns there. It cannot drop the Thread it started on.                                                                                                                                                                                                                        |
| The Ticket ends                               | The Ticket hands back each message it owns and never read. "Read" means that its agent took the Input into a turn.                                                                                                                                                                                                                              |
| `attach` decision                             | The batch goes to an existing Ticket. The Ticket takes part in the Thread and owns the messages. An ended Ticket starts again, and takes part again in the Thread it opened on. The Engine refuses to attach a message to a Ticket that handed it back, to a Ticket that a person stopped, or to an ended Ticket whose Mandate no longer holds. |

### 3.1 Context follows

![Context follows: messages inform the Ticket, without ownership or resume](images/context-follow.svg)

`haumea_thread_follow(thread_key)` gives a Ticket a context follow of a related Thread: the Ticket reads that Thread for information only.
For example, a Ticket about a Teams question gets a context follow of `datadog:monitor:42`.
The Thread records the Ticket in its `members` as `context`.

- A message on the followed Thread goes to the Ticket, marked as context. The agent reads it as information, not as a request.
- A context message gives the Ticket no ownership and no follow-up strength. A person's message there goes to its own Eval.
- A context follower leaves the Thread when it ends; no Eval reopens it from there.
- The gate and the candidate card do not count context followers as Tickets of the Thread.
- `haumea_thread_unrelated` also drops a context follow.

An agent has no tool to stop its own Ticket. A person's request to stop is a message like any other: its Eval gives the `stop` Decision, and the Engine ends the Ticket as stopped by a person ([002](002-policy.md), section 7).

The host tools `haumea_handback`, `haumea_thread_unrelated` and `haumea_thread_follow` call the Engine through `EngineCalls` (`packages/core/src/executor/thread-tools.ts`). Each call is uninterruptible: a halt of the run does not cut an Engine command.
Each request has a reply. Thus the Executor does not depend on the Engine.

### 3.2 Thread membership

A Thread stores its open Tickets in `members`, each as `participant` or `context`, and the last 5 Tickets that ended on it in `ended`, newest last. A Ticket stores its Threads in `threads`, the first being the one it opened on. The steps of `packages/core/src/core/membership.ts` change both records together, so they agree for every open Ticket:

| Step     | When                                     | Effect                                                                                           |
| -------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `join`   | `accept`, `attach`                       | The Ticket takes part. A context follower becomes a participant; an ended Ticket leaves `ended`. |
| `follow` | `haumea_thread_follow`, a verifying wait | The Ticket becomes a context follower, unless it is on the Thread already.                       |
| `leave`  | `haumea_thread_unrelated`                | The Ticket drops the Thread. Not the Thread it opened on.                                        |
| `ended`  | the Ticket ends                          | It leaves `members`. A participant goes to `ended`; a context follower is forgotten.             |

Fan-out reads `members` only, so a message loads the open Tickets of its Thread. An Eval sees the participants and the ended Tickets (`toAssess`), each marked open or ended on the card.
