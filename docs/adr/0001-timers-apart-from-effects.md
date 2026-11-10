# ADR 0001: Timers stay apart from the effect queue

Date: 2026-11-07. Status: accepted.

## Context

haumea has two kinds of durable work:

- **Timers** (`packages/core/src/core/timers.ts`): wake-ups at a time. Kinds: acknowledge, verify, approval expiry. A timer fires one time after it is due. (Until 2026-11-10 a failed handler removed its timer; see the amendment below.)
- **Effects** (`packages/core/src/core/effects.ts`): work owed now, after the transaction that stored it. Kinds: reply, notice, launch, delivery, halt. An effect runs as soon as it can, retries with backoff after a failure, waits behind earlier ones of its kind when the kind is `ordered`, and parks on `Rejected`.

Both are stored, both survive a restart, and both have handlers by kind. The architecture review of 2026-11-07 asked whether they should be one queue.

## Decision

Keep them apart. Each module publishes its handlers of both kinds in one handler set (`packages/core/src/core/handlers.ts`), and one runtime starts both runners (`packages/core/src/app/runtime.ts`). The stores stay separate.

## Why

1. **Time becomes everyone's concern.** One queue needs a "not before" time on `enqueue`. Every effect caller would carry an argument that only timers use.
2. **An ordered kind would wait on the future.** An ordered kind runs one at a time in queue order. A verify entry due in 30 minutes, or 24 hours, at the head of its kind would hold back every later entry, or the runner must skip entries that are not due, which is the timer store again.
3. **The failure meaning differs.** An effect retries with backoff, counts its attempts in its row and parks on `Rejected`. A timer has no attempt count and never parks. (As first written, this reason said that a failed timer is removed. That part was withdrawn; see the amendment.)

## Consequences

- Two runners and two store tables remain: `timers` and `effect`.
- The runners behave the same where it matters: a kind with no handler stays stored until a handler exists, in both.
- A future review should not propose the merge again unless one of the three reasons no longer holds.

## Amendment, 2026-11-10: a failed timer stays

The first form of this decision removed a timer whose handler failed. That lost work: for a verify timer, a watch and a chat schedule the timer is the only record, so one storage error at the wrong moment ended them for ever, against invariant 8 ("a timer becoming due must not erase the obligation before that work finishes").

Now a timer whose handler failed stays stored and fires again after a wait that doubles (5 seconds to 5 minutes). The waits are in the runner's memory; a restart fires the timer at once. The worry of the first form, a person asked two times, does not hold: every handler is idempotent, and the messages they send have fixed ids.

The decision itself stands on reasons 1 and 2.
