// The outbox receipts on SQLite (table `outbox`): each outbound message, its state, attempts and last error.
import { Clock, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { Receipts, StoredMessage } from "../../core/outbox.ts";

const MessageJson = Schema.fromJsonString(StoredMessage);

const ReceiptRow = Schema.Struct({
    body: Schema.String,
    state: Schema.Literals([
        "pending",
        "parked",
        "delivered",
        "abandoned",
        "withdrawn",
    ]),
    attempts: Schema.Number,
    at: Schema.Number,
});

const AttemptsRow = Schema.Struct({ attempts: Schema.Number });

/** The durable receipts. */
export const SqliteReceipts = Layer.effect(
    Receipts,
    Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return {
            put: (message) =>
                Effect.all([
                    Schema.encodeEffect(MessageJson)(message),
                    Clock.currentTimeMillis,
                ]).pipe(
                    Effect.flatMap(
                        ([body, at]) =>
                            sql`INSERT INTO outbox (id, body, state, attempts, next_at, at) VALUES (${message.id}, ${body}, 'pending', 0, 0, ${at}) ON CONFLICT (id) DO NOTHING RETURNING id`
                    ),
                    Effect.map((rows) => rows.length === 1),
                    Effect.orDie
                ),
            get: (id) =>
                sql`SELECT body, state, attempts, at FROM outbox WHERE id = ${id}`.pipe(
                    Effect.flatMap((rows) =>
                        Schema.decodeUnknownEffect(Schema.Array(ReceiptRow))(
                            rows
                        )
                    ),
                    Effect.flatMap((rows) => {
                        const row = rows[0];

                        return row === undefined
                            ? Effect.succeed(undefined)
                            : Effect.map(
                                  Schema.decodeEffect(MessageJson)(row.body),
                                  (message) => ({
                                      message,
                                      state: row.state,
                                      attempts: row.attempts,
                                      at: row.at,
                                  })
                              );
                    }),
                    Effect.orDie
                ),
            sentTo: (channel) =>
                sql`SELECT body, state, attempts, at FROM outbox
                    WHERE json_extract(body, '$.channel.source') = ${channel.source}
                    AND json_extract(body, '$.channel.address') = ${channel.address} ORDER BY rowid`.pipe(
                    Effect.flatMap((rows) =>
                        Schema.decodeUnknownEffect(Schema.Array(ReceiptRow))(
                            rows
                        )
                    ),
                    Effect.flatMap((rows) =>
                        Effect.forEach(rows, (row) =>
                            Effect.map(
                                Schema.decodeEffect(MessageJson)(row.body),
                                (message) => ({
                                    message,
                                    state: row.state,
                                    attempts: row.attempts,
                                    at: row.at,
                                })
                            )
                        )
                    ),
                    Effect.orDie
                ),
            stuck: sql`SELECT body, state, attempts, at, error FROM outbox
                WHERE state IN ('parked', 'abandoned') OR (state = 'pending' AND attempts > 0) ORDER BY rowid`.pipe(
                Effect.flatMap((rows) =>
                    Schema.decodeUnknownEffect(
                        Schema.Array(
                            Schema.Struct({
                                ...ReceiptRow.fields,
                                error: Schema.NullOr(Schema.String),
                            })
                        )
                    )(rows)
                ),
                Effect.flatMap((rows) =>
                    Effect.forEach(rows, (row) =>
                        Effect.map(
                            Schema.decodeEffect(MessageJson)(row.body),
                            (message) => ({
                                message,
                                state: row.state,
                                attempts: row.attempts,
                                at: row.at,
                                error: row.error ?? "",
                            })
                        )
                    )
                ),
                Effect.orDie
            ),
            failed: (id, error) =>
                sql`UPDATE outbox SET attempts = attempts + 1, error = ${error} WHERE id = ${id} RETURNING attempts`.pipe(
                    Effect.flatMap((rows) =>
                        Schema.decodeUnknownEffect(Schema.Array(AttemptsRow))(
                            rows
                        )
                    ),
                    Effect.map((rows) => rows[0]?.attempts ?? 0),
                    Effect.orDie
                ),
            settle: (id, state, error) =>
                sql`UPDATE outbox SET state = ${state}, error = COALESCE(${error ?? null}, error) WHERE id = ${id}`.pipe(
                    Effect.asVoid,
                    Effect.orDie
                ),
            behind: (message, failures) =>
                message.ticketId === undefined
                    ? Effect.succeed(false)
                    : sql`SELECT 1 FROM outbox WHERE state = 'pending' AND attempts < ${failures}
                        AND rowid < (SELECT rowid FROM outbox WHERE id = ${message.id})
                        AND json_extract(body, '$.ticketId') = ${message.ticketId}
                        AND json_extract(body, '$.channel.source') = ${message.channel.source}
                        AND json_extract(body, '$.channel.address') = ${message.channel.address}
                        LIMIT 1`.pipe(
                          Effect.map((rows) => rows.length > 0),
                          Effect.orDie
                      ),
        };
    })
);
