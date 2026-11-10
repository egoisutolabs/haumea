// The transcript of each Ticket on SQLite: its messages in order, and the checkpoint that a compaction sets.
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import type { Journal } from "../../agent/journal.ts";
import {
    BodyRow,
    CheckpointRow,
    MessageJson,
    MessagesJson,
    nextSeq,
    rows,
} from "./journal-rows.ts";

/** The transcript operations of the Journal. */
export const transcripts = (
    sql: SqlClient.SqlClient
): Pick<Journal["Service"], "append" | "transcript" | "checkpoint"> => ({
    append: (ticketId, message, takes = []) =>
        sql
            .withTransaction(
                Effect.gen(function* () {
                    // The Inputs that the message carries are taken in the same transaction.
                    for (const id of takes)
                        yield* sql`UPDATE inbox SET taken = 1 WHERE ticket_id = ${ticketId} AND input_id = ${id}`;

                    const seq = yield* nextSeq(sql, "transcript", ticketId);

                    const body =
                        yield* Schema.encodeEffect(MessageJson)(message);

                    yield* sql`INSERT INTO transcript (ticket_id, seq, body) VALUES (${ticketId}, ${seq}, ${body})`;
                })
            )
            .pipe(Effect.orDie),
    transcript: (ticketId) =>
        Effect.gen(function* () {
            const saved = yield* rows(
                CheckpointRow,
                yield* sql`SELECT after_seq, body FROM transcript_checkpoint WHERE ticket_id = ${ticketId}`
            );

            const point = saved[0];

            const base =
                point === undefined
                    ? []
                    : yield* Schema.decodeEffect(MessagesJson)(point.body);

            const after = point === undefined ? -1 : point.after_seq;

            const found = yield* rows(
                BodyRow,
                yield* sql`SELECT body FROM transcript WHERE ticket_id = ${ticketId} AND seq > ${after} ORDER BY seq`
            );

            const later = yield* Effect.forEach(found, (row) =>
                Schema.decodeEffect(MessageJson)(row.body)
            );

            return [...base, ...later];
        }).pipe(Effect.orDie),
    checkpoint: (ticketId, messages) =>
        sql
            .withTransaction(
                Effect.gen(function* () {
                    const after =
                        (yield* nextSeq(sql, "transcript", ticketId)) - 1;

                    const body =
                        yield* Schema.encodeEffect(MessagesJson)(messages);

                    yield* sql`INSERT INTO transcript_checkpoint (ticket_id, after_seq, body) VALUES (${ticketId}, ${after}, ${body}) ON CONFLICT (ticket_id) DO UPDATE SET after_seq = excluded.after_seq, body = excluded.body`;
                })
            )
            .pipe(Effect.orDie),
});
