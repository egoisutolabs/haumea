// Approvals: a `confirm` tool call waits here until an allowed person answers, or its durable timer expires it.
import { Context, Effect, Layer, type Duration } from "effect";
import type {
    ApprovalOutcome,
    ApprovalRecord,
    ApprovalRequest,
} from "./approval-log.ts";
import { APPROVAL_EXPIRY, approvalWaits } from "./approval-waits.ts";
import { handlers } from "./handlers.ts";
import type { ChannelRef } from "./models/refs.ts";
import type { ApprovalAnswer } from "./models/trigger.ts";

export {
    ApprovalLog,
    inConversation,
    type ApprovalOutcome,
    type ApprovalRecord,
    type ApprovalRequest,
    type ApprovalState,
} from "./approval-log.ts";

export { MemoryApprovalLog } from "./approval-log-memory.ts";

export { approvalFromText } from "./approval-text.ts";

export { APPROVAL_EXPIRY } from "./approval-waits.ts";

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
