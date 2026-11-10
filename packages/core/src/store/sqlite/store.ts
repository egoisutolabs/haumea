// The Store port on SQLite. A storage error is fatal: the process stops, and a restart recovers.
import { Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { isActive } from "../../core/batch.ts";
import { Store } from "../../core/ports.ts";
import {
    DecisionJson,
    DispositionJson,
    encode,
    many,
    one,
    ThreadJson,
    TriggerJson,
} from "./store-rows.ts";
import { ticketsOf } from "./store-tickets.ts";

/** The Store, with each record as one JSON document. */
export const SqliteStore = Layer.effect(
    Store,
    Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return {
            ...ticketsOf(sql),
            transact: (work) =>
                sql
                    .withTransaction(work)
                    .pipe(Effect.catchTag("SqlError", Effect.die)),
            trigger: (id) =>
                sql`SELECT body FROM triggers WHERE id = ${id}`.pipe(
                    Effect.flatMap((rows) => one(TriggerJson, rows)),
                    Effect.orDie
                ),
            saveTrigger: (trigger) =>
                encode(TriggerJson, trigger).pipe(
                    Effect.flatMap(
                        (body) =>
                            sql`INSERT INTO triggers (id, body) VALUES (${trigger.id}, ${body}) ON CONFLICT (id) DO UPDATE SET body = excluded.body`
                    ),
                    Effect.asVoid,
                    Effect.orDie
                ),
            claimTrigger: (trigger) =>
                encode(TriggerJson, trigger).pipe(
                    Effect.flatMap(
                        (body) =>
                            sql`INSERT INTO triggers (id, body) VALUES (${trigger.id}, ${body}) ON CONFLICT (id) DO NOTHING RETURNING id`
                    ),
                    Effect.map((rows) => rows.length === 1),
                    Effect.orDie
                ),
            thread: (key) =>
                sql`SELECT body FROM threads WHERE key = ${key}`.pipe(
                    Effect.flatMap((rows) => one(ThreadJson, rows)),
                    Effect.orDie
                ),
            saveThread: (thread) =>
                encode(ThreadJson, thread).pipe(
                    Effect.flatMap((body) => {
                        const active = isActive(thread) ? 1 : 0;

                        return sql`INSERT INTO threads (key, active, body) VALUES (${thread.key}, ${active}, ${body}) ON CONFLICT (key) DO UPDATE SET active = excluded.active, body = excluded.body`;
                    }),
                    Effect.asVoid,
                    Effect.orDie
                ),
            threadKeys: (source) =>
                sql`SELECT key FROM threads WHERE substr(key, 1, ${source.length + 1}) = ${`${source}:`} ORDER BY rowid`.pipe(
                    Effect.flatMap((rows) =>
                        Schema.decodeUnknownEffect(
                            Schema.Array(Schema.Struct({ key: Schema.String }))
                        )(rows)
                    ),
                    Effect.map((rows) => rows.map((row) => row.key)),
                    Effect.orDie
                ),
            activeThreads: sql`SELECT body FROM threads WHERE active = 1`.pipe(
                Effect.flatMap((rows) => many(ThreadJson, rows)),
                Effect.orDie
            ),
            recentDecisions: (limit) =>
                sql`SELECT body FROM decisions ORDER BY rowid DESC LIMIT ${limit}`.pipe(
                    Effect.flatMap((rows) => many(DecisionJson, rows)),
                    Effect.map((found) => found.toReversed()),
                    Effect.orDie
                ),
            disposition: (triggerId) =>
                sql`SELECT body FROM dispositions WHERE trigger_id = ${triggerId}`.pipe(
                    Effect.flatMap((rows) => one(DispositionJson, rows)),
                    Effect.orDie
                ),
            saveDisposition: (disposition) =>
                encode(DispositionJson, disposition).pipe(
                    Effect.flatMap(
                        (body) =>
                            sql`INSERT INTO dispositions (trigger_id, body) VALUES (${disposition.triggerId}, ${body}) ON CONFLICT (trigger_id) DO UPDATE SET body = excluded.body`
                    ),
                    Effect.asVoid,
                    Effect.orDie
                ),
            saveDecision: (decision) =>
                encode(DecisionJson, decision).pipe(
                    Effect.flatMap(
                        (body) =>
                            sql`INSERT INTO decisions (id, thread_key, body) VALUES (${decision.id}, ${decision.threadKey}, ${body}) ON CONFLICT (id) DO UPDATE SET body = excluded.body`
                    ),
                    Effect.asVoid,
                    Effect.orDie
                ),
            decisions: (threadKey) =>
                sql`SELECT body FROM decisions WHERE thread_key = ${threadKey}`.pipe(
                    Effect.flatMap((rows) => many(DecisionJson, rows)),
                    Effect.orDie
                ),
        };
    })
);
