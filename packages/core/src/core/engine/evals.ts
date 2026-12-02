// Evals (dsh `Evals`): the Evals of a Thread, one batch at a time, until its queue is empty, and the Evals a restart
// cut. One Eval is `eval/run.ts`: the gate, one assessment, the Policy's judgement and what the Engine does with it.
import { Effect } from "effect";
import { claimed, requeued } from "../batch.ts";
import * as Membership from "../membership.ts";
import { evalRunPart } from "./eval/run.ts";
import { evalJudgementsPart } from "./eval/judgements.ts";
import type { EnginePart, Received } from "./part.ts";
import type { Replies } from "./replies.ts";
import type { Tickets } from "./tickets.ts";

export const evalsPart = (
    part: EnginePart,
    tickets: Tickets,
    replies: Replies
) => {
    const { store, updateThread } = part;

    const { runBatch } = evalRunPart(
        part,
        evalJudgementsPart(part, tickets, replies)
    );

    // The Threads whose Eval loop runs in this process. A Thread is in the set from claim to release.
    const running = new Set<string>();

    /** Claim the next batch, or release the Thread when its queue is empty, in one transaction. */
    const claimNext = (key: string) =>
        store.transact(
            Effect.gen(function* () {
                const thread =
                    (yield* store.thread(key)) ?? Membership.emptyThread(key);

                const next = claimed(thread);

                if (next.batch.length === 0) {
                    running.delete(key);

                    return next.batch;
                }

                yield* store.saveThread(next.thread);

                return next.batch;
            })
        );

    const startLoop = (key: string) =>
        store.transact(
            Effect.sync(() => {
                if (running.has(key)) return false;

                running.add(key);

                return true;
            })
        );

    /**
     * Run the Evals of a Thread one batch at a time, until its queue is empty. The caller gets the outcome of the
     * first batch that reached a Decision, or `queued`. (Written out: an Eval can end a Ticket, whose hand-backs
     * start an Eval again.)
     */
    const drain = (key: string): Effect.Effect<Received> =>
        Effect.gen(function* () {
            if (!(yield* startLoop(key))) return "queued" as const;

            // A batch that is claimed while no loop runs is an Eval that was cut (its fiber ended with no
            // Decision). It goes back to the front, so the messages after it do not take its place and lose it.
            yield* updateThread(key, (latest) =>
                (latest.evaluating ?? []).length > 0
                    ? requeued(latest, false)
                    : latest
            );

            let first: Received = "queued";

            for (;;) {
                const batch = yield* claimNext(key);

                if (batch.length === 0) return first;

                const outcome = yield* runBatch(key, batch);

                if (first === "queued" && outcome !== "requeued")
                    first = outcome;
            }
        }).pipe(
            // The loop ended without emptying its queue (an interrupt, or a defect in an Eval): the Thread is free
            // for the next drain. A loop that ended normally released it in `claimNext`.
            Effect.onError(() => Effect.sync(() => running.delete(key)))
        );

    /** After a restart: the cut Evals go back to the front of their queues, and every Thread with a queue runs. */
    const resumeAll = Effect.gen(function* () {
        const active = yield* store.activeThreads;

        yield* Effect.forEach(
            active,
            (thread) =>
                updateThread(thread.key, (latest) =>
                    (latest.evaluating ?? []).length > 0
                        ? requeued(latest, false)
                        : latest
                ).pipe(Effect.andThen(drain(thread.key))),
            { concurrency: "unbounded", discard: true }
        );
    });

    return { drain, resumeAll };
};

export type Evals = ReturnType<typeof evalsPart>;
