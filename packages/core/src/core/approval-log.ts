// The Approval record: what an Approval asks, its states, and the durable log of them.
import { Context, type Effect } from "effect";
import type { ChannelRef } from "./models/refs.ts";
import type { ApprovalAnswer } from "./models/trigger.ts";

/** What a pending approval asks a person. */
export interface ApprovalRequest {
    readonly id: string;
    readonly ticketId: string;
    readonly tool: string;
    /** A short, human-readable summary of the arguments. */
    readonly summary: string;
    /** The conversations where the request is posted. Only an answer from one of them counts. */
    readonly channels: ReadonlyArray<ChannelRef>;
}

/** Whether an answer that came from `from` is in one of the conversations of the request. */
export const inConversation = (
    request: ApprovalRequest,
    from: ReadonlyArray<ChannelRef>
): boolean =>
    from.some((origin) =>
        request.channels.some(
            (channel) =>
                channel.source === origin.source &&
                channel.address === origin.address
        )
    );

/** The end of a wait: a person answered, or nobody answered in time. */
export type ApprovalOutcome = ApprovalAnswer["verdict"] | "expired";

/**
 * The durable state of an Approval: it waits, it ended with an outcome, or it was superseded because its wait
 * ended without one (a restart, or the end of its run). A superseded call got a `not run` result.
 */
export type ApprovalState = "pending" | ApprovalOutcome | "superseded";

export interface ApprovalRecord {
    readonly request: ApprovalRequest;
    readonly state: ApprovalState;
}

/** The durable record of Approvals, so an answer to an old card is recognized after a restart (invariant 8). */
export class ApprovalLog extends Context.Service<
    ApprovalLog,
    {
        readonly put: (request: ApprovalRequest) => Effect.Effect<void>;
        readonly get: (id: string) => Effect.Effect<ApprovalRecord | undefined>;
        /** Set the state of a pending Approval. An Approval that ended keeps its first end. */
        readonly settle: (
            id: string,
            state: Exclude<ApprovalState, "pending">
        ) => Effect.Effect<void>;
        /** At start: every pending Approval lost its wait. */
        readonly supersedePending: Effect.Effect<void>;
    }
>()("haumea/ApprovalLog") {}
