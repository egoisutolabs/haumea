// How an Eval ends: the Policy's judgement of the assessment carried out (open, attach, stop, ignore, reply), or the
// Eval that reached no Decision recorded as `unavailable` or put back in the queue, with a bound on the retries of an
// expired Eval.
import { Effect } from "effect";
import { MAX_EXPIRIES, outOfRetries, requeued, settled } from "../../batch.ts";
import { batchIds, type EnginePart, type After } from "../part.ts";
import type { Replies } from "../replies.ts";
import { assessedOf, judge, stopRefusal } from "../../policy/judge.ts";
import type { Assessed } from "../../models/decision.ts";
import type { Assessment } from "../../ports.ts";
import type { Tickets } from "../tickets.ts";
import type { Batch } from "./gate.ts";
import { evalAcceptPart } from "./accept.ts";
import { evalAttachPart } from "./attach.ts";

/** The answer to an explicit message whose Eval did not finish. */
export const UNAVAILABLE_REPLY =
    "I could not process this message just now. Please send it again in a minute.";

/** Settle a failed Eval or put an expired batch back in the queue. */
export const evalFailurePart = (part: EnginePart, replies: Replies) => {
    const { store, command, updateThread, decide } = part;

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

    return { unavailable, expire };
};

/** Carry out a judgement or record why an Eval did not reach one. */
export const evalJudgementsPart = (
    part: EnginePart,
    tickets: Tickets,
    replies: Replies
) => {
    const { store, decide } = part;
    const { unavailable, expire } = evalFailurePart(part, replies);
    const { accept } = evalAcceptPart(part, tickets, replies);
    const { attachTo } = evalAttachPart(part, tickets);

    /** Only a person's explicit request stops a Ticket, and only through an Eval on the same Thread. */
    const stopFromThread = (
        eval_: Batch,
        ticketId: string,
        reason: string,
        assessed: Assessed,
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
                    assessed,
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
    const carryOut = (
        eval_: Batch,
        assessment: Assessment,
        after: After
    ): Effect.Effect<"accepted" | "attached" | "stopped" | "ignored"> => {
        const { thread, policy, batch } = eval_;
        const trigger = eval_.primary.trigger;

        const judgement = judge(assessment, eval_.primary, policy);

        switch (judgement._tag) {
            case "Open":
                return accept(eval_, judgement, assessedOf(assessment));
            case "Attach":
                return attachTo(
                    eval_,
                    judgement.ticketId,
                    judgement.reason,
                    judgement.assessed
                );
            case "Stop":
                return stopFromThread(
                    eval_,
                    judgement.ticketId,
                    judgement.reason,
                    judgement.assessed,
                    after
                );
            case "Ignore": {
                const plain = {
                    kind: "ignore" as const,
                    reason: judgement.reason,
                    wouldAccept: judgement.wouldAccept,
                    ...batchIds(batch),
                };

                // What the gate recorded beside its code goes with it.
                const ignored =
                    judgement.detail === undefined
                        ? plain
                        : { ...plain, detail: judgement.detail };

                // The model's assessment is kept only when the Policy decided otherwise.
                return decide(
                    trigger,
                    thread,
                    policy,
                    judgement.assessed === undefined
                        ? ignored
                        : { ...ignored, assessed: judgement.assessed }
                ).pipe(Effect.as("ignored" as const));
            }

            case "Reply":
                return decide(trigger, thread, policy, {
                    kind: "ignore",
                    reason: judgement.reason,
                    wouldAccept: false,
                    ...batchIds(batch),
                }).pipe(
                    Effect.andThen(replies.replyTo(trigger, judgement.text)),
                    Effect.as("ignored" as const)
                );
        }
    };

    return { carryOut, unavailable, expire };
};

/** The outcomes an Eval can commit or retry. */
export type EvalJudgements = ReturnType<typeof evalJudgementsPart>;
