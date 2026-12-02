// The Store port on SQLite. Each record is one JSON document in a `body` column. The Ticket reads are one Ticket, the
// open ones, and the ended ones by time. A storage error is fatal: the process stops, and a restart recovers.
import { Effect, Schema, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { Decision } from "../../core/models/decision.ts";
import { Disposition } from "../../core/models/disposition.ts";
import { Thread } from "../../core/models/thread.ts";
import { Ticket, isOpen } from "../../core/models/ticket.ts";
import { Trigger } from "../../core/models/trigger.ts";
import { Store } from "../../core/ports.ts";
import { ticketActivityAt } from "../activity.ts";
import { isActive } from "../../core/batch.ts";

const json = <S extends Schema.Codec<unknown, unknown>>(schema: S) =>
    Schema.fromJsonString(schema);

export const TriggerJson = json(Trigger);
export const ThreadJson = json(Thread);
export const TicketJson = json(Ticket);
export const DecisionJson = json(Decision);
export const DispositionJson = json(Disposition);

export const Body = Schema.Struct({ body: Schema.String });

/** The record of the first row, when there is one. */
export const one = <A>(
    codec: Schema.Codec<A, string>,
    rows: ReadonlyArray<unknown>
) =>
    rows.length === 0
        ? Effect.succeed(undefined)
        : Schema.decodeUnknownEffect(Body)(rows[0]).pipe(
              Effect.flatMap((row) => Schema.decodeEffect(codec)(row.body))
          );

/** The record of each row. */
export const many = <A>(
    codec: Schema.Codec<A, string>,
    rows: ReadonlyArray<unknown>
) =>
    Effect.forEach(rows, (row) =>
        Schema.decodeUnknownEffect(Body)(row).pipe(
            Effect.flatMap((decoded) =>
                Schema.decodeEffect(codec)(decoded.body)
            )
        )
    );

/** The JSON of a record. */
export const encode = <A>(codec: Schema.Codec<A, string>, value: A) =>
    Schema.encodeEffect(codec)(value);

/** The Ticket operations of the Store. */
export const ticketsOf = (
    sql: SqlClient.SqlClient
): Pick<
    Store["Service"],
    | "ticket"
    | "saveTicket"
    | "tickets"
    | "ticketsSince"
    | "endedPage"
    | "openTickets"
    | "recentEnded"
    | "endedUnchecked"
    | "endedCount"
    | "endedBefore"
> => ({
    ticket: (id) =>
        sql`SELECT body FROM tickets WHERE id = ${id}`.pipe(
            Effect.flatMap((rows) => one(TicketJson, rows)),
            Effect.orDie
        ),
    saveTicket: (ticket) =>
        encode(TicketJson, ticket).pipe(
            Effect.flatMap((body) => {
                const open = isOpen(ticket) ? 1 : 0;

                return sql`INSERT INTO tickets (id, open, body, activity_at) VALUES (${ticket.id}, ${open}, ${body}, ${ticketActivityAt(ticket)}) ON CONFLICT (id) DO UPDATE SET open = excluded.open, body = excluded.body, activity_at = excluded.activity_at`;
            }),
            Effect.asVoid,
            Effect.orDie
        ),
    ticketsSince: (cursor, limit, through = Number.MAX_SAFE_INTEGER) =>
        sql`SELECT body FROM tickets WHERE ${
            cursor.id === undefined
                ? sql`activity_at >= ${cursor.at}`
                : sql`(activity_at, id) > (${cursor.at}, ${cursor.id})`
        }
            AND activity_at <= ${through}
            ORDER BY activity_at, id LIMIT ${Math.max(0, limit)}`.pipe(
            Effect.flatMap((rows) => many(TicketJson, rows)),
            Effect.orDie
        ),
    // The index on `activity_at` gives the order; the Source and the sender are read from the stored document.
    endedPage: (before, limit, filters = {}) =>
        sql`SELECT body FROM tickets WHERE open = 0
            AND ${
                before === undefined
                    ? sql`1 = 1`
                    : before.id === undefined
                      ? sql`activity_at <= ${before.at}`
                      : sql`(activity_at < ${before.at} OR (activity_at = ${before.at} AND id > ${before.id}))`
            }
            AND activity_at >= ${filters.since ?? 0}
            AND activity_at <= ${filters.until ?? Number.MAX_SAFE_INTEGER}
            AND ${filters.source === undefined ? sql`1 = 1` : sql`json_extract(body, '$.mandate.basis.source') = ${filters.source}`}
            AND ${filters.actor === undefined ? sql`1 = 1` : sql`json_extract(body, '$.mandate.actor.id') = ${filters.actor}`}
            ORDER BY activity_at DESC, id LIMIT ${Math.max(0, limit)}`.pipe(
            Effect.flatMap((rows) => many(TicketJson, rows)),
            Effect.orDie
        ),
    tickets: sql`SELECT body FROM tickets`.pipe(
        Effect.flatMap((rows) => many(TicketJson, rows)),
        Effect.orDie
    ),
    openTickets: sql`SELECT body FROM tickets WHERE open = 1`.pipe(
        Effect.flatMap((rows) => many(TicketJson, rows)),
        Effect.orDie
    ),
    recentEnded: (limit) =>
        sql`SELECT body FROM tickets WHERE open = 0 ORDER BY rowid DESC LIMIT ${limit}`.pipe(
            Effect.flatMap((rows) => many(TicketJson, rows)),
            Effect.map((found) => found.toReversed()),
            Effect.orDie
        ),
    endedUnchecked:
        sql`SELECT body FROM tickets WHERE open = 0 AND EXISTS (SELECT 1 FROM json_each(body, '$.uncertain') WHERE json_extract(value, '$.checkedAt') IS NULL) ORDER BY rowid`.pipe(
            Effect.flatMap((rows) => many(TicketJson, rows)),
            Effect.orDie
        ),
    endedCount: sql`SELECT COUNT(*) AS n FROM tickets WHERE open = 0`.pipe(
        Effect.flatMap((rows) =>
            Schema.decodeUnknownEffect(
                Schema.Array(Schema.Struct({ n: Schema.Number }))
            )(rows)
        ),
        Effect.map((rows) => rows[0]?.n ?? 0),
        Effect.orDie
    ),
    endedBefore: (at) =>
        sql`SELECT id FROM tickets WHERE open = 0 AND json_extract(body, '$.ended.at') < ${at} ORDER BY rowid`.pipe(
            Effect.flatMap((rows) =>
                Schema.decodeUnknownEffect(
                    Schema.Array(Schema.Struct({ id: Schema.String }))
                )(rows)
            ),
            Effect.map((rows) => rows.map((row) => row.id)),
            Effect.orDie
        ),
});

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
            decisionsSince: (
                cursor,
                limit,
                through = Number.MAX_SAFE_INTEGER
            ) =>
                sql`SELECT body FROM decisions WHERE ${
                    cursor.id === undefined
                        ? sql`activity_at >= ${cursor.at}`
                        : sql`(activity_at, id) > (${cursor.at}, ${cursor.id})`
                }
                    AND activity_at <= ${through}
                    ORDER BY activity_at, id LIMIT ${Math.max(0, limit)}`.pipe(
                    Effect.flatMap((rows) => many(DecisionJson, rows)),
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
                            sql`INSERT INTO decisions (id, thread_key, body, activity_at) VALUES (${decision.id}, ${decision.threadKey}, ${body}, ${Date.parse(decision.at) || 0}) ON CONFLICT (id) DO UPDATE SET body = excluded.body, activity_at = excluded.activity_at`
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
