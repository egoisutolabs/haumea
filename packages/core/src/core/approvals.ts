// Approvals: a `confirm` tool call waits here until an allowed person answers, or its durable timer expires it. The
// waits are registered in memory, recorded in the `ApprovalLog` (`approval-log.ts`) and expired by a durable timer. An
// answer can also come as message text, for Channels without buttons.
import { Clock, Deferred, Duration, Effect, Ref, Context, Layer } from "effect";
import type { ApprovalAnswer } from "./models/trigger.ts";
import {
    ApprovalLog,
    inConversation,
    type ApprovalOutcome,
    type ApprovalRequest,
    type ApprovalRecord,
} from "./approval-log.ts";
import type { ChannelRef } from "./models/refs.ts";
import { Timers } from "./timers.ts";
import { handlers } from "./handlers.ts";

export {
    ApprovalLog,
    approvalActivityAt,
    inConversation,
    type ApprovalOutcome,
    type ApprovalRecord,
    type ApprovalRequest,
    type ApprovalState,
} from "./approval-log.ts";

export { MemoryApprovalLog } from "./approval-log.ts";

const APPROVAL_TEXT = /^\s*(approve|deny)\s+(\S+)\s*$/i;

/**
 * Read an approval answer from message text: `approve <id>` or `deny <id>`. Channels without buttons ask for this
 * text; the Engine accepts it only from an allowed person, as a button.
 */
export const approvalFromText = (text: string): ApprovalAnswer | undefined => {
    const match = APPROVAL_TEXT.exec(text);
    const verb = match?.[1]?.toLowerCase();
    const id = match?.[2];

    if (verb === undefined || id === undefined) return undefined;

    return { approvalId: id, verdict: verb === "approve" ? "approve" : "deny" };
};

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

/** Holds the approvals that wait for a person. The Engine answers them; the Executor waits on them. */
export class Approvals extends Context.Service<
    Approvals,
    {
        /**
         * Register `request`, then run `publish` (which shows the approval id to people), then wait for the answer.
         * The request is registered before it is published, so an answer that comes during `publish` counts.
         * A durable timer expires the wait after `timeout`. The request is removed when the wait ends or is cut.
         */
        readonly request: <E, R>(
            request: ApprovalRequest,
            timeout: Duration.Input,
            publish: Effect.Effect<void, E, R>
        ) => Effect.Effect<ApprovalOutcome, E, R>;
        /**
         * Give the answer of an allowed person, from the conversations `from`. Answers `false` when no approval
         * with that id waits, or when the answer does not come from a conversation of the request.
         */
        readonly answer: (
            answer: ApprovalAnswer,
            from: ReadonlyArray<ChannelRef>
        ) => Effect.Effect<boolean>;
        /** End a wait as expired. The `APPROVAL_EXPIRY` timer handler calls it. */
        readonly expire: (approvalId: string) => Effect.Effect<boolean>;
        /**
         * The record of an Approval that no longer waits, when the answer comes from one of its conversations.
         * The Engine answers such a late answer, so it is not taken for a new request.
         */
        readonly closed: (
            answer: ApprovalAnswer,
            from: ReadonlyArray<ChannelRef>
        ) => Effect.Effect<ApprovalRecord | undefined>;
        readonly pending: Effect.Effect<ReadonlyArray<ApprovalRequest>>;
    }
>()("haumea/Approvals") {
    /**
     * The waits are in memory; the record of each Approval is durable (`ApprovalLog`). After a restart, the cut
     * call gets a `not run` result and the agent asks again; an answer to the old card gets a reply that it closed.
     */
    static readonly layer = Layer.effect(Approvals, approvalWaits);
}

/** The handler of the Approval expiry timer. */
export const approvalHandlers = Effect.gen(function* () {
    const approvals = yield* Approvals;

    return handlers({
        timers: {
            [APPROVAL_EXPIRY]: (timer) =>
                approvals.expire(timer.payload).pipe(Effect.asVoid),
        },
    });
});
