// The waits of the Approvals service: registered in memory, recorded in the `ApprovalLog`, expired by a durable timer.
import { Clock, Deferred, Duration, Effect, Ref } from "effect";
import {
    ApprovalLog,
    inConversation,
    type ApprovalOutcome,
    type ApprovalRequest,
} from "./approval-log.ts";
import type { ChannelRef } from "./models/refs.ts";
import type { ApprovalAnswer } from "./models/trigger.ts";
import { Timers } from "./timers.ts";

/** The timer kind that expires an approval. Its payload is the approval id. */
export const APPROVAL_EXPIRY = "approval-expiry";

interface Pending {
    readonly request: ApprovalRequest;
    readonly outcome: Deferred.Deferred<ApprovalOutcome>;
}

const timerId = (approvalId: string): string => `approval:${approvalId}`;

/** What the `Approvals` service does, built on the timers and the log. `Approvals.layer` provides it. */
export const approvalWaits = Effect.gen(function* () {
    const timers = yield* Timers;
    const log = yield* ApprovalLog;

    // The waits of an earlier process are gone: their calls got a `not run` result.
    yield* log.supersedePending;

    const waiting = yield* Ref.make<ReadonlyMap<string, Pending>>(new Map());

    const remove = (id: string) =>
        Ref.update(waiting, (map) => {
            const next = new Map(map);

            next.delete(id);

            return next;
        });

    const settle = (id: string, outcome: ApprovalOutcome) =>
        Effect.gen(function* () {
            const entry = (yield* Ref.get(waiting)).get(id);

            if (entry === undefined) return false;

            yield* timers.cancel(timerId(id));
            yield* log.settle(id, outcome);

            return yield* Deferred.succeed(entry.outcome, outcome);
        });

    const answer = (given: ApprovalAnswer, from: ReadonlyArray<ChannelRef>) =>
        Effect.gen(function* () {
            const entry = (yield* Ref.get(waiting)).get(given.approvalId);

            if (entry === undefined || !inConversation(entry.request, from))
                return false;

            return yield* settle(given.approvalId, given.verdict);
        });

    const request = <E, R>(
        asked: ApprovalRequest,
        timeout: Duration.Input,
        publish: Effect.Effect<void, E, R>
    ) =>
        Effect.gen(function* () {
            const outcome = yield* Deferred.make<ApprovalOutcome>();
            const now = yield* Clock.currentTimeMillis;

            // Register first: the id is not visible to any person before this point.
            yield* log.put(asked);
            yield* Ref.update(waiting, (map) =>
                new Map(map).set(asked.id, { request: asked, outcome })
            );
            yield* timers.schedule({
                id: timerId(asked.id),
                kind: APPROVAL_EXPIRY,
                at: now + Duration.toMillis(timeout),
                payload: asked.id,
            });
            yield* publish;

            return yield* Deferred.await(outcome);
        }).pipe(
            // A wait cut before an outcome, such as by the end of its run, supersedes the Approval.
            Effect.ensuring(
                remove(asked.id).pipe(
                    Effect.andThen(timers.cancel(timerId(asked.id))),
                    Effect.andThen(log.settle(asked.id, "superseded"))
                )
            )
        );

    const closed = (given: ApprovalAnswer, from: ReadonlyArray<ChannelRef>) =>
        Effect.gen(function* () {
            const record = yield* log.get(given.approvalId);

            if (
                record === undefined ||
                record.state === "pending" ||
                !inConversation(record.request, from)
            )
                return undefined;

            return record;
        });

    const pending = Effect.map(Ref.get(waiting), (map) =>
        Array.from(map.values(), (entry) => entry.request)
    );

    return {
        request,
        answer,
        expire: (id: string) => settle(id, "expired"),
        closed,
        pending,
    };
});
