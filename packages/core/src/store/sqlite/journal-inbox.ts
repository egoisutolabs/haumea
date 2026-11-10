// The inbox of each Ticket on SQLite: the Inputs that wait, and the mark of the ones an agent took.
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import type { Journal } from "../../agent/journal.ts";
import {
    BodyRow,
    InputJson,
    nextSeq,
    rows,
    TicketRow,
} from "./journal-rows.ts";

/** The inbox operations of the Journal. */
export const inboxes = (
    sql: SqlClient.SqlClient
): Pick<Journal["Service"], "enqueue" | "inbox" | "waiting" | "take"> => ({
    enqueue: (ticketId, input) =>
        sql
            .withTransaction(
                Effect.gen(function* () {
                    const seq = yield* nextSeq(sql, "inbox", ticketId);

                    const body = yield* Schema.encodeEffect(InputJson)(input);

                    const before =
                        yield* sql`SELECT 1 FROM inbox WHERE ticket_id = ${ticketId} AND input_id = ${input.id}`;

                    if (before.length > 0) return false;

                    yield* sql`INSERT INTO inbox (ticket_id, input_id, seq, body) VALUES (${ticketId}, ${input.id}, ${seq}, ${body})`;

                    return true;
                })
            )
            .pipe(Effect.orDie),
    inbox: (ticketId) =>
        sql`SELECT body FROM inbox WHERE ticket_id = ${ticketId} AND taken = 0 ORDER BY seq`.pipe(
            Effect.flatMap((result) => rows(BodyRow, result)),
            Effect.flatMap((found) =>
                Effect.forEach(found, (row) =>
                    Schema.decodeEffect(InputJson)(row.body)
                )
            ),
            Effect.orDie
        ),
    waiting: sql`SELECT DISTINCT ticket_id FROM inbox WHERE taken = 0`.pipe(
        Effect.flatMap((result) => rows(TicketRow, result)),
        Effect.map((found) => found.map((row) => row.ticket_id)),
        Effect.orDie
    ),
    take: (ticketId, inputIds) =>
        Effect.forEach(
            inputIds,
            (id) =>
                sql`UPDATE inbox SET taken = 1 WHERE ticket_id = ${ticketId} AND input_id = ${id}`,
            { discard: true }
        ).pipe(Effect.orDie),
});
