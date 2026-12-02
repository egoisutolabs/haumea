// The candidate cards that wait for the orchestrator's decision: their ids, and what happens to an undecided one.
import { Deferred, Effect } from "effect";
import {
    type Assessment,
    AssessorError,
    type Candidate,
} from "../core/ports.ts";

/** The name of the tool that records a decision on a card. */
export const DECIDE = "orchestrator_decide";

/** A card that waits for its decision. */
export interface Pending {
    readonly candidate: Candidate;
    readonly assessment: Deferred.Deferred<Assessment, AssessorError>;
    /** True after the orchestrator ended a run without a decision on this card, and got a reminder. */
    reminded: boolean;
}

/** The cards that wait, by card id. */
export type PendingCards = Map<string, Pending>;

/** The id of one assessment attempt. A later attempt on the same trigger has a new id. */
export const cardId = (triggerId: string, attempt: number): string =>
    `${triggerId}#${attempt}`;

/** Fail the Eval of every card that waits. */
export const failAll = (pending: PendingCards, message: string) =>
    Effect.forEach(
        Array.from(pending.values()),
        (entry) =>
            Deferred.fail(entry.assessment, new AssessorError({ message })),
        { discard: true }
    );

/**
 * After a run, a card without a decision gets one reminder; a second miss fails its Eval. Answers the text of the
 * reminder, when one is due.
 */
export const remindOrFail = (pending: PendingCards) =>
    Effect.gen(function* () {
        const undecided = Array.from(pending.entries()).filter(
            ([, entry]) => !Deferred.isDoneUnsafe(entry.assessment)
        );

        const reminders: Array<string> = [];

        for (const [id, entry] of undecided) {
            if (entry.reminded) {
                yield* Deferred.fail(
                    entry.assessment,
                    new AssessorError({
                        message:
                            "The orchestrator did not decide the candidate.",
                    })
                );
            } else {
                entry.reminded = true;
                reminders.push(id);
            }
        }

        return reminders.length > 0
            ? `You did not decide these cards: ${reminders.join(", ")}. Call ${DECIDE} for each of them now.`
            : undefined;
    });
