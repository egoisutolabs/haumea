// The Approval record: what an Approval asks, its states, the durable log of them, and that log in memory.
import { Context, Effect, Clock, Layer, Ref } from "effect";
import { Buffer } from "node:buffer";
import type { ChannelRef } from "./models/refs.ts";
import type { ActivityCursor } from "./ports.ts";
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
    /** When it was asked, in epoch milliseconds. 0 for a record stored before the times were kept. */
    readonly askedAt: number;
    /** When it left `pending`, in epoch milliseconds. */
    readonly settledAt?: number | undefined;
}

/**
 * The newest time of an Approval: its end, or the time it was asked while it waits. A record with no asked time
 * was asked before the activity feed existed: it has no time there, also after it ends.
 */
export const approvalActivityAt = (record: ApprovalRecord): number =>
    record.askedAt === 0 ? 0 : (record.settledAt ?? record.askedAt);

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
        /**
         * At most `limit` Approvals, ordered by newest time (asked or ended) then id (UTF-8 bytes), after the
         * cursor, at or before `through` when given. The activity feed of the plugins reads it.
         */
        readonly since: (
            cursor: ActivityCursor,
            limit: number,
            through?: number
        ) => Effect.Effect<ReadonlyArray<ApprovalRecord>>;
    }
>()("haumea/ApprovalLog") {}

// Time first, then the UTF-8 bytes of the id, as the SQLite record orders them.
const order = (left: ApprovalRecord, right: ApprovalRecord): number =>
    approvalActivityAt(left) - approvalActivityAt(right) ||
    Buffer.compare(Buffer.from(left.request.id), Buffer.from(right.request.id));

/** The Approval record in memory, for tests and local runs. */
export const MemoryApprovalLog = Layer.effect(
    ApprovalLog,
    Effect.gen(function* () {
        const records = yield* Ref.make<ReadonlyMap<string, ApprovalRecord>>(
            new Map()
        );

        // Give every pending record that `pick` names an end at this moment.
        const end = (
            state: Exclude<ApprovalRecord["state"], "pending">,
            pick: (id: string) => boolean
        ) =>
            Effect.flatMap(Clock.currentTimeMillis, (settledAt) =>
                Ref.update(
                    records,
                    (map) =>
                        new Map(
                            Array.from(map, ([id, record]) => [
                                id,
                                record.state === "pending" && pick(id)
                                    ? { ...record, state, settledAt }
                                    : record,
                            ])
                        )
                )
            );

        return {
            put: (request) =>
                Effect.flatMap(Clock.currentTimeMillis, (askedAt) =>
                    Ref.update(records, (map) =>
                        map.has(request.id)
                            ? map
                            : new Map(map).set(request.id, {
                                  request,
                                  state: "pending",
                                  askedAt,
                              })
                    )
                ),
            get: (id) => Effect.map(Ref.get(records), (map) => map.get(id)),
            settle: (id, state) => end(state, (other) => other === id),
            supersedePending: end("superseded", () => true),
            since: (cursor, limit, through = Number.POSITIVE_INFINITY) =>
                Effect.map(Ref.get(records), (map) => {
                    const from = cursor.id;

                    return Array.from(map.values())
                        .filter((record) => {
                            const at = approvalActivityAt(record);

                            if (at > through || at < cursor.at) return false;

                            return (
                                from === undefined ||
                                at > cursor.at ||
                                Buffer.compare(
                                    Buffer.from(record.request.id),
                                    Buffer.from(from)
                                ) > 0
                            );
                        })
                        .sort(order)
                        .slice(0, Math.max(0, limit));
                }),
        };
    })
);
