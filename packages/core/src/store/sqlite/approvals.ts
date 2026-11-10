// The Approval record on SQLite: each Approval request and its state, so a late answer is recognized after a restart.
import { Effect, Layer, Schema } from "effect";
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
});

/** The durable Approval record. */
export const SqliteApprovalLog = Layer.effect(
    ApprovalLog,
    Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return {
            put: (request) =>
                Schema.encodeEffect(RequestJson)(request).pipe(
                    Effect.flatMap(
                        (body) =>
                            sql`INSERT INTO approvals (id, body, state) VALUES (${request.id}, ${body}, 'pending') ON CONFLICT (id) DO NOTHING`
                    ),
                    Effect.asVoid,
                    Effect.orDie
                ),
            get: (id) =>
                sql`SELECT body, state FROM approvals WHERE id = ${id}`.pipe(
                    Effect.flatMap((rows) =>
                        Schema.decodeUnknownEffect(Schema.Array(Row))(rows)
                    ),
                    Effect.flatMap((rows) => {
                        const row = rows[0];

                        return row === undefined
                            ? Effect.succeed(undefined)
                            : Effect.map(
                                  Schema.decodeEffect(RequestJson)(row.body),
                                  (request) => ({ request, state: row.state })
                              );
                    }),
                    Effect.orDie
                ),
            settle: (id, state) =>
                sql`UPDATE approvals SET state = ${state} WHERE id = ${id} AND state = 'pending'`.pipe(
                    Effect.asVoid,
                    Effect.orDie
                ),
            supersedePending:
                sql`UPDATE approvals SET state = 'superseded' WHERE state = 'pending'`.pipe(
                    Effect.asVoid,
                    Effect.orDie
                ),
        };
    })
);
