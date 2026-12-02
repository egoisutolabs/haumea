// The Approval record on SQLite: each Approval request, its state and its times, so a late answer is recognized
// after a restart and the activity feed can read what was asked and answered.
import { Clock, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { ApprovalLog } from "../../core/approvals.ts";
import { ChannelRef } from "../../core/models/refs.ts";

const RequestJson = Schema.fromJsonString(
    Schema.Struct({
        id: Schema.String,
        ticketId: Schema.String,
        tool: Schema.String,
        summary: Schema.String,
        channels: Schema.Array(ChannelRef),
    })
);

const Row = Schema.Struct({
    body: Schema.String,
    state: Schema.Literals([
        "pending",
        "approve",
        "deny",
        "expired",
        "superseded",
    ]),
    asked_at: Schema.Number,
    settled_at: Schema.NullOr(Schema.Number),
});

const records = (rows: ReadonlyArray<unknown>) =>
    Schema.decodeUnknownEffect(Schema.Array(Row))(rows).pipe(
        Effect.flatMap(
            Effect.forEach((row) =>
                Effect.map(
                    Schema.decodeEffect(RequestJson)(row.body),
                    (request) => ({
                        request,
                        state: row.state,
                        askedAt: row.asked_at,
                        settledAt: row.settled_at ?? undefined,
                    })
                )
            )
        )
    );

/** The durable Approval record. */
export const SqliteApprovalLog = Layer.effect(
    ApprovalLog,
    Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return {
            put: (request) =>
                Effect.all([
                    Schema.encodeEffect(RequestJson)(request),
                    Clock.currentTimeMillis,
                ]).pipe(
                    Effect.flatMap(
                        ([body, at]) =>
                            sql`INSERT INTO approvals (id, body, state, asked_at, activity_at) VALUES (${request.id}, ${body}, 'pending', ${at}, ${at}) ON CONFLICT (id) DO NOTHING`
                    ),
                    Effect.asVoid,
                    Effect.orDie
                ),
            get: (id) =>
                sql`SELECT body, state, asked_at, settled_at FROM approvals WHERE id = ${id}`.pipe(
                    Effect.flatMap(records),
                    Effect.map((found) => found[0]),
                    Effect.orDie
                ),
            settle: (id, state) =>
                Effect.flatMap(
                    Clock.currentTimeMillis,
                    (at) =>
                        sql`UPDATE approvals SET state = ${state}, settled_at = ${at}, activity_at = ${at} WHERE id = ${id} AND state = 'pending'`
                ).pipe(Effect.asVoid, Effect.orDie),
            // A row with no asked time is from before the feed existed: it ends, and it stays out of the feed.
            supersedePending: Effect.flatMap(
                Clock.currentTimeMillis,
                (at) =>
                    sql`UPDATE approvals SET state = 'superseded', settled_at = ${at}, activity_at = CASE WHEN asked_at = 0 THEN activity_at ELSE ${at} END WHERE state = 'pending'`
            ).pipe(Effect.asVoid, Effect.orDie),
            since: (cursor, limit, through = Number.MAX_SAFE_INTEGER) =>
                sql`SELECT body, state, asked_at, settled_at FROM approvals WHERE ${
                    cursor.id === undefined
                        ? sql`activity_at >= ${cursor.at}`
                        : sql`(activity_at, id) > (${cursor.at}, ${cursor.id})`
                }
                    AND activity_at <= ${through}
                    ORDER BY activity_at, id LIMIT ${Math.max(0, limit)}`.pipe(
                    Effect.flatMap(records),
                    Effect.orDie
                ),
        };
    })
);
