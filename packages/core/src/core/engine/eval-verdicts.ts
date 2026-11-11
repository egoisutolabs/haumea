// How an Eval ends: the Policy's judgement of the assessment carried out (open, attach, stop, ignore, reply), or
// the Eval that reached no Decision recorded as `unavailable` or put back in the queue.
import { Effect } from "effect";
import { MAX_EXPIRIES, outOfRetries, requeued, settled } from "../batch.ts";
import { judge, Judgement, stopRefusal } from "../policy/judge.ts";
import type { Assessment } from "../ports.ts";
import { evalAcceptPart } from "./eval-accept.ts";
import { evalAttachPart } from "./eval-attach.ts";
import type { Batch } from "./eval-gate.ts";
import { batchIds, type After, type EnginePart } from "./part.ts";
import type { Replies } from "./replies.ts";
import type { Tickets } from "./tickets.ts";

/** The answer to an explicit message whose Eval did not finish. */
export const UNAVAILABLE_REPLY =
    "I could not process this message just now. Please send it again in a minute.";

export const evalVerdictsPart = (
    part: EnginePart,
    tickets: Tickets,
    replies: Replies
) => {
    const { store, command, updateThread, decide } = part;
    const { accept } = evalAcceptPart(part, tickets, replies);
    const { attachTo } = evalAttachPart(part, tickets);

    /** Only a person's explicit request stops a Ticket, and only through an Eval on the same Thread. */
    const stopFromThread = (
        eval_: Batch,
        ticketId: string,
        reason: string,
        after: After
    ) =>
        Effect.gen(function* () {
            const { thread, policy } = eval_;
            const trigger = eval_.primary.trigger;

            // The target is read in this transaction: the Eval's view of the Thread may be older (invariant 4).
            const target = eval_.tickets.some(
                (ticket) => ticket.id === ticketId
            )
                ? yield* store.ticket(ticketId)
                : undefined;

            const refused = stopRefusal(
                trigger,
                eval_.primary.strength,
                target
            );

            if (refused !== undefined || target === undefined) {
                yield* decide(trigger, thread, policy, {
                    kind: "ignore",
                    reason: refused ?? "stop_refused",
                });

                return "ignored" as const;
            }

            // The Decision first: `letGo` does not send the stop message itself to Eval again.
            yield* decide(trigger, thread, policy, {
                kind: "stop",
                reason,
                ticketId,
            });
            yield* tickets.end(
                target,
                { by: "person", outcome: "stopped" },
                reason,
                after
            );

            return "stopped" as const;
        });

    /** The Policy judges the assessment (`policy/judge.ts`); the Engine carries the judgement out. */
    const carryOut = (eval_: Batch, assessment: Assessment, after: After) => {
        const { thread, policy, batch } = eval_;
        const trigger = eval_.primary.trigger;

        return Judgement.$match(judge(assessment, eval_.primary, policy), {
            Open: (opening) => accept(eval_, opening),
            Attach: (verdict) =>
                attachTo(eval_, verdict.ticketId, verdict.reason),
            Stop: (verdict) =>
                stopFromThread(eval_, verdict.ticketId, verdict.reason, after),
            Ignore: (verdict) =>
                decide(trigger, thread, policy, {
                    kind: "ignore",
                    reason: verdict.reason,
                    wouldAccept: verdict.wouldAccept,
                    ...batchIds(batch),
                }).pipe(Effect.as("ignored" as const)),
            Reply: (verdict) =>
                decide(trigger, thread, policy, {
                    kind: "ignore",
                    reason: verdict.reason,
                    wouldAccept: false,
                    ...batchIds(batch),
                }).pipe(
                    Effect.andThen(replies.replyTo(trigger, verdict.text)),
                    Effect.as("ignored" as const)
                ),
        });
    };

    /** The Eval did not reach a Decision: record it, answer a person who asked, settle the batch. */
    const unavailable = (eval_: Batch, reason: string) =>
        command(() =>
            decide(eval_.primary.trigger, eval_.thread, eval_.policy, {
                kind: "unavailable",
                reason,
                ...batchIds(eval_.batch),
            }).pipe(
                // A person who asked must not wait for an answer that never comes.
                Effect.andThen(
                    eval_.primary.strength === "explicit"
                        ? replies.replyTo(
                              eval_.primary.trigger,
                              UNAVAILABLE_REPLY
                          )
                        : Effect.void
                ),
                Effect.andThen(updateThread(eval_.key, settled)),
                Effect.as("unavailable" as const)
            )
        );

    /** An expired Eval goes back to the queue, at most `MAX_EXPIRIES` times in a row. */
    const expire = (eval_: Batch) =>
        Effect.gen(function* () {
            const latest = (yield* store.thread(eval_.key)) ?? eval_.thread;

            if (outOfRetries(latest))
                return yield* unavailable(
                    eval_,
                    `The assessment did not finish in time, ${MAX_EXPIRIES + 1} times in a row.`
                );

            yield* updateThread(eval_.key, (thread) => requeued(thread, true));

            return "requeued" as const;
        });

    return { carryOut, unavailable, expire };
};

export type EvalVerdicts = ReturnType<typeof evalVerdictsPart>;
