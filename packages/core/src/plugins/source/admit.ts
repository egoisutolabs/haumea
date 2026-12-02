// Owns what haumea does with the answers of a simple Source: the check of what `receive` or a poll turn answered,
// and the storing of each answer through the Inbox. A request and a poll turn share it, so an event means the
// same thing on both ways in.
import { Effect, Result } from "effect";
import type { Inbox } from "../../sources/inbox.ts";
import type { SimpleSource } from "./definition.ts";
import {
    approvalTrigger,
    checkAnswers,
    eventTrigger,
    type ReceiveAnswers,
    type Received,
} from "./event.ts";

/** An event of a row that the kind did not declare cannot be admitted: no rule could name its row. */
const rowFault = <S>(
    source: SimpleSource<S>,
    answered: ReadonlyArray<Received>
): string | undefined => {
    const rows = source.rows;

    if (rows === undefined) return undefined;

    const wrong = answered.find(
        (one) =>
            one._tag === "event" &&
            !Object.hasOwn(rows, one.value.row ?? "events")
    );

    return wrong?._tag === "event"
        ? `\`row\` is "${wrong.value.row ?? "events"}", which is not a row of this kind. The rows are: ${Object.keys(rows).join(", ")}.`
        : undefined;
};

/** The checked answers of a kind, or the one sentence that says why they cannot be used. */
export const checkedAnswers = <S>(
    source: SimpleSource<S>,
    made: ReceiveAnswers
): Result.Result<ReadonlyArray<Received>, string> => {
    const checked = checkAnswers(made);

    if (Result.isFailure(checked)) return checked;

    const fault = rowFault(source, checked.success);

    return fault === undefined ? checked : Result.fail(fault);
};

/** Store one checked answer through the Inbox. `id` names it when the answer has no id; `at` is when it came. */
export const admitted = <S>(
    inbox: Inbox["Service"],
    source: SimpleSource<S>,
    instance: string,
    one: Received,
    given: { readonly id: string; readonly at: string }
) => {
    const { id, at } = given;

    switch (one._tag) {
        case "event":
            return inbox.admit(
                eventTrigger(one.value, instance, {
                    id,
                    at,
                    answers: source.send !== undefined,
                    observed:
                        source.rows?.[one.value.row ?? "events"]?.observed,
                })
            );
        case "approval":
            return inbox.admit(
                approvalTrigger(one.value, instance, { id, at })
            );
        case "closed":
            return inbox.threadClosed(
                `${instance}:${one.value.closed}`,
                one.value.outcome ?? "closed",
                at
            );
        case "reopened":
            return inbox.threadReopened(`${instance}:${one.value.reopened}`);
        case "respond":
            return Effect.void;
    }
};
