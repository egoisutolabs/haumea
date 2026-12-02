# Haumea invariants

Status: these are the guarantees of durable work in haumea. They were recorded on 2026-11-06 as requirements,
before the code met them. The table below says, for each one, whether the code holds it today and which tests
prove it. A change of the code must keep each guarantee; a change of a guarantee needs its reason and a test.

| #   | Invariant                                                             | Holds today                                                                                                                                            | Tests (in `packages/core/test/`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Acknowledged input cannot disappear                                   | Yes                                                                                                                                                    | `review/review-engine.test.ts` ("concurrent duplicate intake records the trigger once", "recovery runs the Eval of a trigger admitted just before a crash"); `sources/github/test/github.test.ts` ("stores a signed comment before it answers 202"); `handback.test.ts` and `ownership.test.ts` for the milestones of an input                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2   | Moving work is atomic                                                 | Yes                                                                                                                                                    | `effects.test.ts` ("an effect commits and rolls back with its decision"); `outbox.test.ts` ("a message commits and rolls back with its decision"); `crash-matrix.test.ts`. `pnpm test:sqlite` runs the Engine suites on SQLite, where a transaction rolls back                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 3   | Each fact has one durable authority                                   | Yes, by the structure of the code: the Engine is the only writer of the domain state                                                                   | No test yet proves the invariant as a whole. `apps/cli/test/boundaries.test.ts` holds the package boundary only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 4   | Only the current attempt can advance work                             | Yes                                                                                                                                                    | `engine.test.ts` ("ignores callbacks of an Assignment that is not current"); `review/review-engine.test.ts` ("a Report of a replaced Assignment is refused"); `review/review-orchestrator.test.ts` ("an expired assessment cannot decide the replacement assessment"); `effect-ownership.test.ts`; `eval/failed-judgement.test.ts` ("ends as \"not judged\" when the model call dies, and the next message of the Thread is judged", "judges a batch that an earlier Eval left claimed, with the message that came after it", on memory and SQLite); `orchestrator-summary-failure.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 5   | Every external effect has a recorded intent and an uncertainty policy | Yes                                                                                                                                                    | `executor.test.ts` ("runs an auto-tier write, journals its intent and outcome, and reports ready"); `execution.test.ts` ("an external call that a crash cut stays on the Ticket as an unknown outcome, and does not run again"); `unknown-outcome.test.ts`; `plugin/reconcile.test.ts`; `outbox.test.ts` for outbound messages; `write-once.test.ts` ("a write whose outcome is unknown is not done a second time", on memory and SQLite); `crash-matrix.test.ts` ("an eager model that calls a cut write again does not make the write run twice, at any crash point"); `plugin/effect-tool-failures.test.ts`; `tool/call-times.test.ts`; `state.test.ts` ("keeps the calls of two Tickets apart when a model provider gives both the same call id", "refuses a second intent of a call that ended, and lets a cut call be begun again", on memory and SQLite); `store/tool-calls-migration.test.ts`; `recovery/repeated-call-id.test.ts` ("a model that repeats a call id does not hide a cut write"); `run-died.test.ts` ("a write whose tool dies ends its call, not the run")                                                          |
| 6   | Every model-issued tool call is accounted for                         | Yes                                                                                                                                                    | `executor.test.ts` ("after a restart, gives a cut write an interrupted result and does not run it again", "recognizes interrupted host calls even when their tools are disabled now"); `code.test.ts` ("a stop during a script leaves its running inner call interrupted and uncertain"); `recovery/`, with `recovery/repeated-call-id.test.ts` ("a cut write that took the id of an answered read in a record of before is uncertain, and the read keeps its record"); `run-died.test.ts` ("a run that dies reports failed, records its cut write as uncertain, and the next Input runs", on memory and SQLite)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 7   | Authorization remains host-owned and revocable                        | Yes                                                                                                                                                    | `policy.test.ts` ("has no default: a tool that no rule names does not run, whatever it says about itself", "revokes an addressed Mandate when its sender leaves the list"); `review/review-boundaries.test.ts`; `recovery/authority.test.ts`; `executor.test.ts` ("does not replay a cut call that the current Policy no longer makes read"); `policy/model-cannot-widen.test.ts` ("a model that accepts everything cannot open work the Policy does not permit", on memory and SQLite, with a property over random Policies and batches of several events, one to four, that a model accepts, attaches or stops; "a message of a person who is not allowed is no request of a Ticket that a batch opens", "... that a batch is attached to", "beside an allowed person's request, ..."); `judge.test.ts` ("the standing of each Trigger of a batch"); `chat-schedules.test.ts` ("is cancelled by a person's stop of the Ticket that made it, and outlives a Ticket that ends otherwise"); `tool/refusal-texts.test.ts`; `plugin/effect-tool-failures.test.ts` for invariant 5 (a write's failure is never assumed to have changed nothing) |
| 8   | Waiting is durable work                                               | Yes. A pending Approval does not go on after a restart: its record becomes `superseded`, the call gets a "not run" result, and the agent can ask again | `approvals.test.ts` ("supersedes an Approval whose wait a restart cut"); `runtime.test.ts` ("fires the due timers of known kinds, and keeps a timer whose kind has no handler"); `effects.test.ts` ("runs an effect that a stopped process left, after the restart"); `watches.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 9   | Completion is defined at each level                                   | Yes                                                                                                                                                    | `engine.test.ts` ("binds the Thread its Source says it opened on, so a ready waits for that Thread to close"); `handback.test.ts` ("sends the messages a Ticket owns and never read to Eval when the Ticket ends"); `outbox.test.ts` ("parks a refused message, which no longer holds back the later ones")                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 10  | Recovery makes an explicit, durable decision                          | Yes                                                                                                                                                    | `crash-matrix.test.ts` ("a crash before or after any commit of a piece of work loses nothing and repeats no write"); `lifecycle.test.ts` ("applies the restart rule"); `execution.test.ts` ("no stored effect runs before the restart rule has decided every open Ticket"); `restart/`; `repair.test.ts` ("replaces a running Assignment whose session has no live run fiber"); `run-died.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

"Holds today" is a claim about the tests of the repository, with a scripted model and test servers. What ran
against real systems is in [docs/004-roadmap.md](docs/004-roadmap.md), section 2: a write that a crash cut has
not run against a real system. [docs/018-security.md](docs/018-security.md) says what the guarantees do not
cover.

These invariants specify guarantees, not a required runtime design. They can be
implemented with transactional domain commands, durable effect queues, and
recoverable agent sessions. A general pi-style durable task state machine is not
a prerequisite. Assignment below means an identified execution attempt for a
Ticket; it describes a responsibility the implementation must represent.

## Central invariant

Every accepted piece of work must have a durable terminal outcome or a durable
owner responsible for its next action or wait. It must never exist only in a
fiber or in-memory queue.

The Engine owns business decisions. Tickets own work and authority; Assignments
identify execution attempts; agent sessions own conversation progress. Durable
effects own pending external obligations. Effect fibers carry out those
obligations. Recovery follows explicit rules over these records rather than
guessing progress from conversation text.

## 1. Acknowledged input cannot disappear

Once Haumea acknowledges receiving a message, that message must be stored with
enough information to route it after a restart. Receiving the same source event
again must resolve to the same logical input.

An HTTP `202` must mean "durably received." It does not mean that processing or
delivery has finished.

Input accounting distinguishes these milestones:

| Milestone | Meaning                                                                                       |
| --------- | --------------------------------------------------------------------------------------------- |
| Received  | The source input is durably stored and identifiable on redelivery.                            |
| Queued    | A durable routing or delivery obligation names the input and its owner.                       |
| Delivered | The target session durably holds the input, in history or a pending inbox.                    |
| Read      | The session took the input into a model step; this does not establish that the step finished. |
| Resolved  | The owning work records how the input was handled, explicitly declined, or cancelled.         |

Delivered does not imply read, and read does not imply resolved. A hand-back
transfers responsibility; it does not by itself resolve the request. A crash
after a read must leave enough state to recover the unfinished work.

## 2. Moving work is atomic

Within Haumea's transactional store, a domain change and any resulting external
obligation must commit together. External delivery happens afterward, with a
stable identity and an explicit retry or reconciliation policy.

Examples:

- Accepting an evaluation creates the Ticket, its Mandate, its initial Assignment,
  and its pending launch obligation, and settles the evaluated batch atomically.
- Sending inputs to an agent keeps their delivery obligation until the target
  durably accepts them. Retrying uses the same delivery identity.
- Handing back a message also establishes its next routing obligation.
- Queuing a reply records its receipt identity and pending delivery together.

There must be no crash window where neither stage owns the work. Across separate
stores or external systems, use a durable handoff with acknowledgement and
deduplication; do not assume a shared transaction. External calls do not execute
inside domain transactions; their durable obligations do.

## 3. Each fact has one durable authority

Business state and execution state have different owners:

- A Ticket owns the work's scope, Mandate, subscriptions, and business outcome.
- An Assignment identifies the current execution attempt and its lifecycle.
- An agent session owns conversation history and input consumption progress.
- A durable effect or outbox record owns a pending launch, delivery, or other
  external obligation.

Each fact has one authoritative writer. Other components report facts or request
changes through that owner's interface. Fibers and caches reflect these records;
they do not independently decide what is running, finished, or still owed.

A transcript checkpoint is not an execution checkpoint. What the agent remembers
and what must happen next are different records. Persisting a conversation alone
does not establish whether an interrupted model request should resume, restart,
or require reconciliation. That decision belongs to explicit recovery rules.

## 4. Only the current attempt can advance work

Each evaluation or execution attempt has an identity. Its result can commit only
if that attempt still owns the relevant state.

If evaluation A times out and B replaces it, A's late response cannot resolve B.
Interrupting A's fiber is useful cleanup; checking ownership at commit is the
correctness guarantee. The ownership check and resulting state change must be
atomic.

Worker reports and delivery acknowledgements identify their Assignment. Effect
attempts identify the queued generation they are executing. A stale completion
cannot settle a replacement Assignment or delete a newer queued obligation.

## 5. Every external effect has a recorded intent and an uncertainty policy

Before calling an external system, persist the operation, arguments,
authorization reference, and replay policy. Afterward, persist its result
together with the corresponding execution transition.

If the process dies between those writes:

- Retry when the operation is safely repeatable and remains authorized.
- Reconcile using an external operation ID or idempotency key when available.
- Otherwise record "outcome unknown" and require a deliberate next action.

While an effect's outcome is unknown and nobody settled it, the host does not do it a second time, whoever asks.
A Ticket that has such a call of a tool gets no new call of that tool run: not by recovery, and not by the model,
which may ask for the same write again in other words. The rule is by the tool and not by its arguments, so that a
write worded anew is still held back. The host itself tells a person of each such call. The work is not reported
as done, and so does not end as completed, while the call is unsettled. A call is settled when its tool's lookup
answers, or when a person says what they found; then the tool runs again, and the agent is told what was found.

A missing outcome never proves that the effect did not happen. Local persistence
alone cannot guarantee exactly-once execution in an external system. This rule
also applies to outbound messages.

The record of a call is the call's own. The host makes a call's identity: a call is one of its Ticket, and its id
is unique in the Ticket whatever id the model provider sent (a provider may number the calls of each answer from
the start). The intent, the outcome, the Approval and the evidence of a call all hang off that identity, so a second
call never takes the record of a first one; a second intent for a call that the Journal holds is refused loudly,
never dropped. A tool whose run dies inside haumea ends its call, not the run: a write that died is an unknown
outcome, as a cut write is, and a read that died is a failed call.

## 6. Every model-issued tool call is accounted for

Every model-issued tool call must remain accounted for, including calls awaiting
approval or not yet started. A completed tool outcome must either commit with its
transcript result or leave a durable obligation that repairs the transcript
without repeating the effect.

Before another model turn, each preceding tool call must have a result, including
denied, failed, or interrupted results. Recovery cannot inspect only unfinished
external intents. Host tools are also subject to transcript consistency and
durable accounting for any state changes they make.

If recovery replaces a session, its abandoned calls retain explicit interrupted
or unresolved status. Starting a new session cannot erase uncertain effects or
carry an incomplete tool round into a new model request.

A run whose fiber ends with a defect is accounted for as a crash is, at once: its calls with an intent and no
outcome get a result (a write is recorded as uncertain and a person is told), the session is released so that a
later Input starts a run, and a person reads a `failed` Report.

## 7. Authorization remains host-owned and revocable

The model proposes actions; the host authorizes them. A ticket's original
acceptance is not permanent permission.

Before starting an external action, including recovery replay, the host checks
the current mandate and applicable policy. Approval binds to a specific operation
and arguments. An earlier replay classification does not override current
authorization.

The same holds for starting work. An assessor only proposes: whether an event may open a Ticket, or add a
request to one, is a function of the Policy and the event. An inferred accept stands only under an enabled rule
whose `when` holds for that event, with a sender the lists or an admission row admit. The Tickets of a Thread
admit a follow-up to themselves and to nothing new: a message of a person who is not allowed, and whom no
admission row admits, opens no work and adds no request to any, whatever the model answers. An answer to an
Approval from someone who may not approve is recorded as refused and is never read as a message. A model that
accepts everything cannot widen what the Policy permits.

This holds for each Trigger of a batch. An Eval judges a batch by its primary Trigger, which gives the Eval its
strength and lends its sender's authority to nothing beside it: each Trigger keeps its own gate result to the end
of the Eval. A Trigger that may open no work alone (a person who is not allowed, a message no rule matches) is no
request Input of any Ticket and owned by none: it gets an `ignore` Decision of its own. What nobody asked for (an
inferred event) is context, not a request, of work a person asked for. Two allowed people in one batch both make
requests. The Mandate is built from the Triggers that may be requests.

A committed stop prevents new actions from being authorized for that work.
Effects already in flight may still need reconciliation; cancellation does not
prove that an external effect was prevented or undone. A person's stop of a Ticket cancels the chat schedules that
the Ticket set up, so the stopped work makes no more requests in a person's name; a Ticket that ends otherwise
keeps them. (Open: a chat schedule is still created on the model's word that a person asked; see
`docs/008-agents.md`.)

## 8. Waiting is durable work

Approval requests, retry deadlines, timers, and pending deliveries must survive
restart with a recorded owner and a defined action when the wait ends. This may
be a queued domain command or delivery, rather than a saved task phase.

A timer becoming due makes work runnable. It must not erase the obligation before
that work finishes or durably transfers responsibility. An in-memory waiter or
queue may accelerate execution, but must not be the only record of the wait.

## 9. Completion is defined at each level

A model turn ending does not finish an Assignment. An Assignment reporting ready
does not necessarily finish its Ticket. A Ticket may still be waiting for a
followed pull request to merge or another domain condition to hold.

Each level can finish only when its owned inputs and obligations are completed,
explicitly failed, cancelled, or durably transferred. Pending result delivery
may belong to the outbox after execution finishes; delivery failure must remain
visible and recoverable there.

Finishing cannot leave an unowned follow-up in a steering queue or an unrecorded
report in memory. An unknown external outcome must remain explicitly recorded
and assigned for reconciliation; marking the parent finished cannot erase it.

## 10. Recovery makes an explicit, durable decision

For interrupted work, recovery decides whether to resume the existing session,
replace its Assignment, retry a pending delivery, wait, or require reconciliation.
It need not resume at a persisted model phase.

The decision and any resulting obligations must be durable, preserve ownership
of unresolved inputs and effects, and reject results from superseded attempts.
Repeating recovery after another crash must not create duplicate Assignments or
lose pending work. An empty inbox alone is not evidence that execution finished.

## Implementation priority and verification

First preserve dsh's domain transaction boundaries, Assignment identity, durable
effects, and input accounting. Specify recovery decisions at those boundaries.
Then decide which model and tool operations need pi-style execution checkpoints.
Persisted run phases are one implementation option, not the starting assumption.

For each transition, interrupt execution immediately before and after its commit,
restart, and verify that work is neither lost nor silently repeated. Also exercise
the interval between an external effect and recording its outcome: recovery must
follow the declared retry, reconciliation, or uncertainty policy.

Include duplicate input delivery, late results from superseded attempts, policy
changes during waits, and cancellation during external calls. Check durable
records and externally observable behavior, not only whether the process resumes.
Exercise delivered-but-unread inputs, read-but-unresolved inputs, replacement
Assignments, and outbox delivery after execution has finished. Verify that each
fact retains its authoritative owner through recovery.
