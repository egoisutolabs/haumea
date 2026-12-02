// The effect queue on SQLite, in the same database as the Store, so an effect commits with its decision.
import { Clock, Effect, Layer, Queue, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { EffectQueue, PARKED } from "../../core/effects.ts";

const Row = Schema.Struct({
    kind: Schema.String,
    key: Schema.String,
    payload: Schema.String,
    seq: Schema.Number,
    generation: Schema.Number,
    attempts: Schema.Number,
    due: Schema.Number,
});

/** The durable effect queue. */
export const SqliteEffects = Layer.effect(
    EffectQueue,
    Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const wake = yield* Queue.sliding<void>(1);

        return {
            // An effect enqueued again keeps its queue position; its payload, generation and schedule change.
            enqueue: (kind, key, payload) =>
                Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis;

                    // SQLite's durable AUTOINCREMENT sequence cannot reuse a deleted committed row's identity.
                    yield* sql`INSERT INTO effect (kind, key, payload, generation, attempts, due, error)
                        VALUES (${kind}, ${key}, ${payload}, 0, 0, ${now}, '')
                        ON CONFLICT (kind, key) DO UPDATE SET payload = excluded.payload, generation = generation + 1,
                        attempts = 0, error = '', due = excluded.due`;
                    yield* Queue.offer(wake, undefined);
                }).pipe(Effect.orDie),
            cancel: (kind, key) =>
                sql`DELETE FROM effect WHERE kind = ${kind} AND key = ${key}`.pipe(
                    Effect.asVoid,
                    Effect.orDie
                ),
            pending: (kind, key) =>
                (key === undefined
                    ? sql`SELECT 1 FROM effect WHERE kind = ${kind} LIMIT 1`
                    : sql`SELECT 1 FROM effect WHERE kind = ${kind} AND key = ${key}`
                ).pipe(
                    Effect.map((rows) => rows.length > 0),
                    Effect.orDie
                ),
            unpark: (kind) =>
                Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis;

                    yield* kind === undefined
                        ? sql`UPDATE effect SET due = ${now} WHERE due = ${PARKED}`
                        : sql`UPDATE effect SET due = ${now} WHERE due = ${PARKED} AND kind = ${kind}`;
                    yield* Queue.offer(wake, undefined);
                }).pipe(Effect.orDie),
            retryNow: (kind, key) =>
                Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis;

                    const changed =
                        yield* sql`UPDATE effect SET due = ${now} WHERE kind = ${kind} AND key = ${key} AND (due = ${PARKED} OR attempts > 0) RETURNING 1 AS n`;

                    if (changed.length > 0) yield* Queue.offer(wake, undefined);

                    return changed.length > 0;
                }).pipe(Effect.orDie),
            parked: (kind) =>
                sql`SELECT key FROM effect WHERE kind = ${kind} AND due = ${PARKED} ORDER BY seq`.pipe(
                    Effect.flatMap((rows) =>
                        Schema.decodeUnknownEffect(
                            Schema.Array(Schema.Struct({ key: Schema.String }))
                        )(rows)
                    ),
                    Effect.map((rows) => rows.map((row) => row.key)),
                    Effect.orDie
                ),
            rows: (kind, limit, dueBy = PARKED - 1) =>
                sql`SELECT kind, key, payload, seq, generation, attempts, due FROM effect WHERE kind = ${kind} AND due <= ${dueBy} ORDER BY seq LIMIT ${limit}`.pipe(
                    Effect.flatMap((rows) =>
                        Schema.decodeUnknownEffect(Schema.Array(Row))(rows)
                    ),
                    Effect.orDie
                ),
            listed: sql`SELECT kind, key, payload, seq, generation, attempts, due, error FROM effect ORDER BY seq`.pipe(
                Effect.flatMap((rows) =>
                    Schema.decodeUnknownEffect(
                        Schema.Array(
                            Schema.Struct({
                                ...Row.fields,
                                error: Schema.String,
                            })
                        )
                    )(rows)
                ),
                Effect.orDie
            ),
            complete: (row) =>
                sql`DELETE FROM effect WHERE kind = ${row.kind} AND key = ${row.key} AND seq = ${row.seq} AND generation = ${row.generation}`.pipe(
                    Effect.asVoid,
                    Effect.orDie
                ),
            reschedule: (row, due, failed) =>
                (failed === undefined
                    ? sql`UPDATE effect SET due = ${due} WHERE kind = ${row.kind} AND key = ${row.key} AND seq = ${row.seq} AND generation = ${row.generation}`
                    : sql`UPDATE effect SET due = ${due}, attempts = attempts + 1, error = ${failed} WHERE kind = ${row.kind} AND key = ${row.key} AND seq = ${row.seq} AND generation = ${row.generation}`
                ).pipe(Effect.asVoid, Effect.orDie),
            wake,
        };
    })
);
