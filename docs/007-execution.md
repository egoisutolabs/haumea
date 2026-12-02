# 007 Durable execution

This document tells how haumea keeps work through a crash: commands and durable effects, Assignments,
the restart rule, self-repair, timers, the outbox and the stored state.
It builds on [003 Architecture](003-architecture.md).

## 1 Commands, effects and Assignments

![Commit first, then act: an Engine command stores the records and the effects owed in one transaction; the effect runner does the effects after the commit](images/durable-effects.svg)

haumea keeps the transaction boundaries of dsh-superagent: each change of the domain is one Engine command, and each command is one `Store.transact`.
What must happen after the command, such as a launch, a delivery or a message, is a durable effect in the same transaction (`EffectQueue`, a port of dsh `app/effects.ts`).
The effect runner (`runEffects`) does the effect after the commit, with retries. So no crash leaves work that no record owns.

| Effect kind | Key        | Done by                                                                     | Retry                                           |
| ----------- | ---------- | --------------------------------------------------------------------------- | ----------------------------------------------- |
| `launch`    | Assignment | `AgentRuntime.launch`, then `assignmentStarted`                             | 2 s, doubling to 1 minute                       |
| `delivery`  | Ticket     | `AgentRuntime.deliver`, then `inputsDelivered`                              | 2 s, doubling to 1 minute; waits for the launch |
| `halt`      | Assignment | `AgentRuntime.halt`                                                         | 2 s, doubling to 1 minute                       |
| `reply`     | message id | the Source sender (section 8.3)                                             | 5 s, doubling to 10 minutes                     |
| `notice`    | Report     | the orchestrator's memory                                                   | in order                                        |
| `poll`      | watch      | one read of a watch's tool ([008 Agents at work](008-agents.md), section 4) | 2 s, doubling to 1 minute                       |

An effect enqueued again replaces the payload of a waiting one. An attempt removes its row only if the payload did not change since (`seq` and `generation`), so a stale attempt never removes newer work.
A handler that fails with `Later` runs again later without counting a failure. A handler that fails with `Rejected` (the far side refused the payload itself) parks the effect: it keeps its payload and has no timer, until the next start or an `unpark`.

## 2 Intake

1. `Engine.admit` is one transaction: it stores the Trigger only if no Trigger has its id (a unique write), and routes it. It answers an Approval, gives the Trigger to the open Tickets on its Thread as an Input, or queues it on its Thread for an Eval.
2. The Source answers its sender (202) only after `admit`. A queued Thread is durable, so a restart runs its Eval.

## 3 Assignments

An Assignment is one execution attempt of a Ticket (dsh `Assignment`): `pending` → `running` → `ended`. The last one is the current one.

Every change of a Ticket and its Assignments is a pure step of the **Ticket lifecycle** (`packages/core/src/core/lifecycle/`, terms in `GLOSSARY.md`). A step takes the Ticket as read in the command's transaction and answers a named refusal (`gone`, `ended`, `not-current`, `not-started`, `finished`, `stale-wait`) or the new Ticket with its follow-up work: start, deliver or stop an Assignment, set or remove the confirmation timer. The Engine saves the Ticket and does the work in the same transaction (`apply`); messages, Decisions, Threads and ownership stay with the Engine.

| Operation                                           | Needs the named Assignment to be                                    | File           |
| --------------------------------------------------- | ------------------------------------------------------------------- | -------------- |
| Launch (`assignmentStarted`, the `launch` effect)   | current and live (pending or running)                               | `execution.ts` |
| Delivery (`inputsDelivered`, the `delivery` effect) | current and running; the effect waits (`Later`) while it is pending | `execution.ts` |
| Worker Report (`report`)                            | current and running                                                 | `report.ts`    |
| Host Report (self-repair `blocked`)                 | current and live                                                    | `report.ts`    |
| Replace (restart, self-repair)                      | current and live                                                    | `ticket.ts`    |

- An `accept` is one transaction: the Ticket, its first Assignment (pending), its Inputs (`undelivered`), the `launch` effect, its Membership of the Thread, the Decision, the held acknowledgement, the ownership of the batch's messages from people ([006 Evals and routing](006-routing.md), section 3), and the settled batch.
- The `launch` effect binds the agent session to the Assignment and repairs its transcript ([008 Agents at work](008-agents.md), section 2.2). Then `assignmentStarted` marks it `running` and queues the `delivery` of its Inputs.
- The `delivery` effect gives the `undelivered` Inputs to the session, then `inputsDelivered` records them. The session keeps each Input one time, so a second delivery has no effect.
- A Report is an Engine command (`EngineCalls.report`), so `haumea_report` returns only after the Report is stored. A delivery is recorded before the agent can take its Inputs, so no Report comes before the delivery it answers. Only the current Assignment of an open Ticket can report, take Inputs or start, in the state the table above names; any other gets `stale`.
- A resumed Ticket, and a Ticket that a restart interrupted, get a new Assignment.

### 3.1 Evidence before `ready`

A `ready` Report must show what its result rests on. `haumea_report` checks this before the Report goes to the Engine. A refused `ready` is a tool error, so the worker checks again or reports `blocked`.

What a `ready` Report carries:

| Field       | Contents                                                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `evidence`  | The entries, numbered from 1. Each entry names the id of a tool call and has a `quote`: words of the call's result, at most 300 characters. |
| `unchecked` | What the worker did not check.                                                                                                              |
| The text    | It cites the entries as `[1]`, `[2]`.                                                                                                       |

What the check refuses:

- An id that is not a call of the Ticket, or a call that failed, or a call of a host tool.
- An entry without a quote, or with a quote that is not in the stored result (white space aside). So a fact in a result was read from a system and not written from memory.
- A number in the text without an entry.
- A `ready` without evidence when the Ticket made a tool call. An answer that used no system needs none.

The check proves that the words are there. It does not prove that the conclusion drawn from them is right.

A call that a compaction took out of the history is still evidence: the check reads the Journal's record of the Ticket's calls. For the same reason, a `ready` without evidence is refused when the Journal holds any call of the Ticket, also after a compaction took every result out of the history.

What a person sees (`references` in `packages/core/src/core/models/report.ts`):

1. The text.
2. `Not checked: <unchecked>`.
3. What keeps the Ticket open, if anything does.
4. A heading `Evidence`, then one paragraph for each entry, as in a paper: `[n]`, the tool with its arguments, the minute in UTC when the call started, and the quote. The tool and the quote are code, so that Markdown reads no character of them as formatting.

Each entry keeps when its call started (`at`), because a fact about a running system is only as good as it is new.
The prompt tells the worker that a sentence without a number is its own conclusion and must read as one, and to name a change as a cause, not its author.

## 4 Restart rule

At start, `Engine.recover` decides each open Ticket by dsh's rule (`interrupted`):

| Current Assignment | Latest Report, and Inputs after it                                               | Decision                                                                  |
| ------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `pending`          | any                                                                              | Queue its launch again.                                                   |
| `running`          | `waiting`, `ready`, `blocked` or `failed`, and no Input delivered at or after it | Keep it. Queue the delivery of its `undelivered` Inputs, if any.          |
| `running`          | anything else                                                                    | End it (`host restarted`). A new Assignment gets the recovery note first. |

The decision is stored, so a second restart finds a pending Assignment and does not make a third one. Recovery never reads the transcript to guess what ran.
The list of open Tickets only picks which Tickets to look at: each one is read again and decided in its own transaction (`restartCase`), so a Ticket that ended meanwhile is left alone. The self-repair pass reads the Ticket again inside the transaction that repairs it. A stop from an Eval does the same. So neither acts on a Ticket that changed in the meantime.

Before the next model turn, the Executor gives each cut call a result. A saved result goes into the transcript
without running the tool again. A replay-safe read runs again only if the current Policy and Mandate still
allow it as `read`, and no before-call hook refuses it. The host checks authority again after those hooks,
immediately before the replay. Watch polls also recheck that their Ticket is open and their watch still exists.
The host never repeats a write.

The replacement Assignment owns all unfinished calls of its Ticket as soon as the restart decision commits.
This includes calls inside a script or helper that have no transcript entry. Its launch recovers those calls.
The old Assignment's halt stops its old session, but cannot mark the replacement's calls interrupted or uncertain.
Halt checks the current Assignment in the same transaction that accounts for cut calls. The per-Ticket recovery
lock prevents halt and launch from writing outcomes at the same time; the stored Assignment decides ownership.
Thus either order gives the same result: an eligible read runs again and adds no uncertain entry; a write is
reconciled or recorded uncertain once. Another restart keeps saved outcomes and does not repeat completed calls.

A run whose fiber ends with a defect is accounted for at once, as a crash is ([008 Agents at work](008-agents.md), section 2): its calls with an intent and no outcome get a result (a write is recorded as uncertain), the session is released, and the Assignment reports `failed`; a later Input starts a run.

A person's STOP ends the current Assignment without a replacement. Its halt still records every call with an
intent and no outcome as interrupted and uncertain, including reads. If the person stops a replacement before
its launch, that replacement's halt accounts for the inherited calls. A cancelled call can still have changed the other system.

For a cut write with an intent, an optional plugin `reconcile` reads whether it happened when no result was
saved, or a stop left an unchecked interrupted outcome. It uses the original arguments and call id ([014 Plugin reference](014-plugin-reference.md), section 9). This read requires a current
tier other than `deny`, a valid Mandate, and permission from the before-call hooks. The host rechecks the tier
and Mandate after the hooks, immediately before the lookup. `done` gives the call a
success text confirming its effect after a restart. `not done` gives it an error text saying it did not happen
and the agent may call again. No callback, no permission, no answer, a failure, or a timeout leaves the outcome
unknown and recorded for a person. A hook that asks for confirmation also blocks the read after a restart.
The author must keep this callback read-only; the host cannot prove that.
The host journals a confirmed answer first, then asks the Engine to mark any uncertain entry for that call
checked on the Ticket. The Journal text says the tool's `reconcile` confirmed it. If a crash cuts this pair of
writes, the next recovery uses the saved answer to close the entry without another lookup. This repair also
covers script calls with no transcript entry. A cut read remains uncertain when a person's stop records it.
Recovery can check an interrupted write left by an earlier stop. It preserves a confirmed answer and uses it
in the transcript.
A crash before the Journal write can repeat the read.

## 5 Ending a Ticket

A Ticket ends in one transaction with what it owns (dsh `end` and `letGo`):

- Its Assignments end, and each one gets a `halt` effect.
- Each person's message that it owns and that its agent never got or never read goes back: it records a hand-back ("The Ticket ended before it read this message."), and the message goes to an Eval if no other Ticket owns it and no Decision settled it.
- Each person's message that it owns and that its agent read is resolved by the Ticket: the Disposition records the Ticket and its outcome.

## 6 Self-repair and the stall watch

Every minute, after the restart rule, two passes run:

1. The self-repair pass (`Engine.repair`) looks for work that no record owns: a pending Assignment whose `launch` effect is gone, `undelivered` Inputs whose `delivery` effect is gone, or a running Assignment that has not settled and that no session runs, or whose session's runs ended (no live run fiber). It asks the Executor what it holds for the Assignment (`Executor.holds`): the effect queue stays the Executor's own. A finding must hold on two passes in a row, so work that moves is not touched. The pass queues the work again, or replaces the Assignment, and records the repair on the Ticket (`repairs`). It repairs each kind at most twice since the Ticket's latest Report; then the Ticket reports `blocked`, and a person's message releases it.
2. The stall watch (`watchPass`) sends one notice when an agent makes no progress for 15 minutes, a tool call runs for an hour, or a launch waits 30 minutes. The message id names the point of progress, so the outbox sends it one time. The watch changes no record.

`waitingOf` (`packages/core/src/core/stage.ts`) derives what a Ticket waits for, and who acts next: a person (an Approval or an answer), the worker, a new event, or nothing. A Report counts only while no Input reached its Assignment after it. The orchestrator's Ticket list shows it.

## 7 Stops

A person's stop in a conversation goes through an Eval: the agent hands the request back with `haumea_handback`, and the Eval decides `stop`. The agent itself never declares a stop (a concept dsh rejects). An operator stops a Ticket directly with `Engine.stop` (dsh `stopTicket`, the `EngineForPeople` role).
If the agent did not read the request before the Ticket ended, `letGo` sends it to an Eval.

## 8 Persistence

The state is in one SQLite file (`state.path`). The migrations of `packages/core/src/store/sqlite/database.ts` make these tables:

| Table                                         | Contents                                                                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `dispositions`                                | The owners and the hand-backs of each person's message that reached Tickets (migration `0004_dispositions`).            |
| `triggers`, `threads`, `tickets`, `decisions` | One JSON document for each record. The Schema of `core/models/` decodes it.                                             |
| `transcript`                                  | The messages of each Ticket, in order. `Prompt.Message` decodes them.                                                   |
| `tool_calls`                                  | The intent of each external call, and its outcome. The key is the Ticket and the call id (`0017_tool_calls_by_ticket`). |
| `inbox`                                       | The Inputs of each Ticket, with a `taken` flag. The key is the Ticket and the Input id.                                 |
| `timers`                                      | The durable timers, with their due time.                                                                                |
| `outbox`                                      | The outbox receipts: each outbound message, its state, attempts and last error (migration `0006_outbox`).               |
| `effect`                                      | The durable effects, with their payload, queue position, generation and retry state (`0007_effects`).                   |
| `approvals`                                   | Each Approval request and its state (migration `0008_approvals`).                                                       |
| `transcript_checkpoint`                       | The summary and the kept messages that a transcript starts from after a compaction (`0003_transcript_checkpoint`).      |
| `policy_revision`                             | Each saved Policy as a full snapshot (`0011_policy`). The newest one is the Policy in force.                            |
| `lesson`                                      | The Lessons that haumea keeps for later Tickets (`0014_lessons`; [008 Agents at work](008-agents.md), section 11).      |

### 8.1 What keeps the state small

The work that runs at each event or each minute must not grow with the age of the state:

- The passes (the restart rule, the self-repair pass, the stall watch, a Policy change) read `Store.openTickets`, which uses the `open` column and its index (migration `0012_open_tickets`). Only a person's overview reads every Ticket.
- A Thread remembers its newest 500 Triggers (`THREAD_HISTORY`, `packages/core/src/core/membership.ts`). Its record is written whole at each event, and a Thread such as a Datadog monitor gets events for as long as haumea runs. The Triggers themselves stay stored.
- A position in a transcript or an inbox is one after the highest position, not the number of rows, so removing rows cannot make two rows share a position.

**Retention** (`packages/core/src/app/retention.ts`). With `state.keepDays` set, a pass at the start and then once a day clears the Journal of each Ticket that ended more than that many days ago: its transcript, its tool calls with their results, and its inbox. That is nearly all of the state's size. The Ticket stays, with its Reports, their evidence quotes and its unknown outcomes; so do its messages and Decisions. After that a person can read what was asked and what was answered, but not the agent's steps or a tool's full result, and a Ticket that is resumed starts without its old transcript. Without `state.keepDays` nothing is ever removed: that is the default, because what is removed cannot be read again. SQLite uses the freed pages again; the file does not get smaller by itself. A cleared Ticket is marked (`journalClearedAt`): the dashboard says why its results have quotes and no raw data, and an agent that resumes the Ticket is told that its earlier steps are gone.

The dashboard reads bounded sets too: the open Tickets, the 100 Tickets that ended last, and the newest Decisions (`Store.recentEnded`, `recentDecisions`, `endedCount`).

### 8.2 Timers

`runTimers` fires each due timer, then removes it with `complete`. A crash while a handler runs leaves the timer stored, so it fires again after the restart.
A timer whose kind has no handler stays stored and fires once a handler exists; the runner logs the kind one time. A timer whose handler failed stays stored, and fires again after 5 seconds, then after a wait that doubles to at most 5 minutes; a restart fires it at once. The waits are in the runner's memory only: the stored timer is the record (invariant 8). The health board names a failing timer ([ADR 0001](adr/0001-timers-apart-from-effects.md)).

`complete` does not remove a timer that its handler set again. Each handler is idempotent:

- An Approval expiry of an Approval that does not wait has no effect.
- A held acknowledgement has a fixed message id, so the outbox sends it one time.

### 8.3 Outbox

Every Channel message goes through the outbox (`packages/core/src/core/outbox.ts`, a port of dsh `app/outbox.ts`):

1. `Outbox.send` stores a receipt and a `reply` effect in one transaction, which joins the transaction of the command that sends the message. A message commits with its decision. A second send of the same id does nothing. A text that is longer than its Source accepts (Teams: 12,000 characters; GitHub: 60,000) is stored as several messages, cut at a paragraph, a line or a word, each marked `(part 2 of 3)`; a code block that a cut divides is closed and opened again (`packages/core/src/core/message-parts.ts`). The first part keeps the message id, and each part waits behind the one before it. An approval card is never cut.
2. The `reply` effect sends the message through the sender of its Source. A message of a Ticket waits while an earlier message of the same Ticket to the same conversation waits, until that one failed 3 times. So an acknowledgement goes out before its answer.
3. After a failure, the next attempt waits 5 seconds. The wait doubles after each failure, to at most 10 minutes.
4. After 12 failed attempts, haumea gives the message up (dsh never does). It logs an error and keeps the receipt with its last error (`abandoned`).

5. A message that its Source refuses (Teams: HTTP 4xx other than 408 and 429) parks at once. It no longer holds back later messages of its Ticket, and it is tried again at the next start.

A message for a Source that is turned off waits without counting a failed attempt, and goes out when the Source is back. Every other effect has a limit too: after 30 failed attempts (`MAX_EFFECT_ATTEMPTS`) an effect parks, as a refused one does. A parked effect is on the dashboard, runs again when a person asks or at the next start, and no longer holds back the later effects of an ordered kind. A part of a cut message waits for the part before it, also when the message is of no Ticket.

Delivery is at least once, and this is the declared policy for messages: a crash after a Source accepted a message, and before the receipt recorded it, sends the message again.
The message ids of the Engine and the guard are stable, such as `<ticket id>:report3:0`, so a second send of the same message has no effect.

### 8.4 Handler sets

Each module that schedules a timer kind or queues an effect kind publishes the handlers of its kinds (`packages/core/src/core/handlers.ts`):

| Handler set            | Kinds                            |
| ---------------------- | -------------------------------- |
| `engineHandlers`       | acknowledge, verify (timers)     |
| `approvalHandlers`     | approval expiry (timer)          |
| `outboxHandlers`       | reply (effect)                   |
| `noticeHandlers`       | notice (effect)                  |
| `executionHandlers`    | launch, delivery, halt (effects) |
| `pollHandlers`         | watch (timer), poll (effect)     |
| `scheduleHandlers`     | schedule (timer)                 |
| `chatScheduleHandlers` | chat-schedule (timer)            |

`allHandlers` in `packages/core/src/app/runtime.ts` joins them; two modules that claim one kind stop the start. The kind names stay inside their modules. Tests fire timers with `fireDue`, the pass that `runTimers` repeats, through the same handlers (`packages/core/test/support/harness.ts`, `fire`).

### 8.5 Storage errors

A storage error is fatal. The process stops, and a restart recovers from the stored state.
The memory adapters have the same behavior for tests. `packages/core/test/state.test.ts` runs each case on both.
