// A run that failed at the model: which failures pass and go on by themselves, how often and after which wait, and
// what the agent and a person read about them.
import { Duration, Effect, Result } from "effect";
import type { AiError } from "effect/ai";
import { plainFailure } from "../llm/health.ts";

/** How often a run that failed for a passing reason goes on by itself, and its first wait, doubled each time (dsh). */
export const TRANSIENT_TRIES = 3;

/** The first wait before a failed run goes on. */
export const TRANSIENT_BACKOFF = "15 seconds";

/** What the agent reads when its run goes on after a failure that passed (dsh `resumeAfter`). */
export const resumeNote = (error: AiError.AiError): string =>
    `Your last turn failed for a passing reason (${error.reason._tag}). Continue the work where it stopped. Check the result of your last tool call before you repeat it.`;

/**
 * The model gateway's budget is used up (dsh `retry-health.ts`): no retry helps until a person raises it. LiteLLM
 * answers it with 422, or 429 in older versions; a 429 reads as a rate limit whose message drops the gateway's text,
 * so the check reads the whole reason, with the answer's body and its error type.
 */
const overBudget = (error: AiError.AiError): boolean =>
    /budget_exceeded|\bBudget has been exceeded/i.test(
        `${error.message} ${JSON.stringify(error.reason)}`
    );

/** What a person reads when a run failed at the model. The provider's own text stays in the log. */
export const failureText = (error: AiError.AiError): string => {
    if (overBudget(error))
        return "The model budget is used up, so I stopped. Raise the budget in the model gateway, then retry this Ticket.";

    return error.isRetryable
        ? "I could not reach the model: it was not available for some minutes. The work stopped where it was. Retry this Ticket when the model answers again."
        : `I stopped, because the model did not take my request. ${plainFailure(error)} Then retry this Ticket.`;
};

/**
 * A failure that can pass: the same Assignment goes on after a wait, without a worker slot (dsh `TRANSIENT_TRIES`).
 * A restart during the wait finds a running Assignment, and the restart rule decides it. `again` makes one more
 * attempt, with the note the agent reads.
 */
export const goingOn = <A, R>(
    ticketId: string,
    first: Result.Result<A, AiError.AiError>,
    again: (
        note: string
    ) => Effect.Effect<Result.Result<A, AiError.AiError>, never, R>
) =>
    Effect.gen(function* () {
        let result = first;

        for (
            let tries = 1;
            Result.isFailure(result) &&
            result.failure.isRetryable &&
            !overBudget(result.failure) &&
            tries <= TRANSIENT_TRIES;
            tries++
        ) {
            yield* Effect.logWarning("run failed; it goes on", {
                ticket: ticketId,
                tries,
                error: plainFailure(result.failure),
            });
            yield* Effect.sleep(
                Duration.times(
                    Duration.fromInputUnsafe(TRANSIENT_BACKOFF),
                    2 ** (tries - 1)
                )
            );
            result = yield* again(resumeNote(result.failure));
        }

        return result;
    });
