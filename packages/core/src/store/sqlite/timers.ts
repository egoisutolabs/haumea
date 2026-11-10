// The Timers port on SQLite. A timer that was due while the process was down, or whose handler a crash cut,
// fires at the next tick.
import { Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { Timers } from "../../core/timers.ts";

const TimerRow = Schema.Struct({
    id: Schema.String,
    kind: Schema.String,
    at: Schema.Number,
    payload: Schema.String,
});

/** The durable Timers. */
export const SqliteTimers = Layer.effect(
    Timers,
    Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return {
            schedule: (timer) =>
                sql`INSERT INTO timers (id, kind, at, payload) VALUES (${timer.id}, ${timer.kind}, ${timer.at}, ${timer.payload}) ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, at = excluded.at, payload = excluded.payload`.pipe(
                    Effect.asVoid,
                    Effect.orDie
                ),
            cancel: (id) =>
                sql`DELETE FROM timers WHERE id = ${id}`.pipe(
                    Effect.asVoid,
                    Effect.orDie
                ),
            due: (now) =>
                sql`SELECT id, kind, at, payload FROM timers WHERE at <= ${now} ORDER BY at`.pipe(
                    Effect.flatMap((result) =>
                        Schema.decodeUnknownEffect(Schema.Array(TimerRow))(
                            result
                        )
                    ),
                    Effect.orDie
                ),
            complete: (timer) =>
                sql`DELETE FROM timers WHERE id = ${timer.id} AND at = ${timer.at} AND payload = ${timer.payload}`.pipe(
                    Effect.asVoid,
                    Effect.orDie
                ),
        };
    })
);
