// Owns the poll loop of a simple Source: at an interval, one turn asks the provider for what is new, each answer
// is stored through the Inbox, and only then the turn's cursor is kept. A turn that fails is logged and tried
// again at the next interval with the same cursor, so a crash or a failure repeats a turn and never skips one:
// the Inbox removes an event it has stored already by the event's id.
import { createHash } from "node:crypto";
import { Clock, Effect, Result } from "effect";
import { Inbox } from "../../sources/inbox.ts";
import type { SourceInstance } from "../../sources/kind.ts";
import type { Redactor } from "../redact.ts";
import { causeText, ran } from "../work.ts";
import { admitted, checkedAnswers } from "./admit.ts";
import type { BoundPoll, SimpleSource } from "./definition.ts";
import type { Received } from "./event.ts";

/** How long one turn may take, in seconds. A provider that does not answer does not hold the loop. */
export const POLL_TURN_DEADLINE = 60;

/** The id of an answer that has none: a hash of the answer, so the same item is the same event on every turn. */
const fallbackId = (one: Received): string =>
    `poll-${createHash("sha256").update(JSON.stringify(one.value)).digest("hex").slice(0, 32)}`;

/**
 * One turn of a poll: ask, check, store every answer, then keep the cursor. Answers how many answers it stored.
 * It fails with one sentence when the turn failed or answered something haumea cannot use; nothing of that turn
 * is kept then, and its cursor stays where it was.
 */
export const pollTurn = <S>(
    source: SimpleSource<S>,
    instance: SourceInstance<S>,
    poll: BoundPoll<S>
): Effect.Effect<number, string, Inbox> =>
    Effect.gen(function* () {
        const inbox = yield* Inbox;

        const turn = yield* ran(
            () => poll.turn(instance.id, instance.settings),
            POLL_TURN_DEADLINE
        ).pipe(Effect.mapError(causeText));

        const checked = checkedAnswers(source, turn.events);

        if (Result.isFailure(checked))
            return yield* Effect.fail(
                `it answered something haumea cannot use from \`poll.run\`: ${checked.failure}`
            );

        const at = new Date(yield* Clock.currentTimeMillis).toISOString();

        // Each answer is stored before the cursor moves: a crash between the two repeats the turn.
        for (const one of checked.success)
            yield* admitted(inbox, source, instance.id, one, {
                id: fallbackId(one),
                at,
            });

        yield* Effect.mapError(turn.commit, causeText);

        return checked.success.length;
    });

/** The loop of an instance, for the background of the serving process: a turn, then the wait, without an end. */
export const pollLoop = <S>(
    source: SimpleSource<S>,
    instance: SourceInstance<S>,
    poll: BoundPoll<S>,
    redact: Redactor
): Effect.Effect<void, never, Inbox> =>
    pollTurn(source, instance, poll).pipe(
        Effect.catch((why) =>
            Effect.logWarning(
                `The ${source.kind} Source ${instance.id} could not poll: ${redact(why).slice(0, 500)} It tries again at the next interval.`
            )
        ),
        Effect.andThen(Effect.sleep(poll.every)),
        Effect.forever
    );
