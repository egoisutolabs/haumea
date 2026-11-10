# Haumea invariants

Status: proposed architectural requirements, recorded 2026-11-06. These are not
claims that the current implementation satisfies every invariant.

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

A missing outcome never proves that the effect did not happen. Local persistence
alone cannot guarantee exactly-once execution in an external system. This rule
also applies to outbound messages.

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

## 7. Authorization remains host-owned and revocable

The model proposes actions; the host authorizes them. A ticket's original
acceptance is not permanent permission.

Before starting an external action, including recovery replay, the host checks
the current mandate and applicable policy. Approval binds to a specific operation
and arguments. An earlier replay classification does not override current
authorization.

A committed stop prevents new actions from being authorized for that work.
Effects already in flight may still need reconciliation; cancellation does not
prove that an external effect was prevented or undone.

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
