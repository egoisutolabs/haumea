// The Tickets of the Store on SQLite: one Ticket, the open ones, and the ended ones by time.
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import { isOpen } from "../../core/models/ticket.ts";
import type { Store } from "../../core/ports.ts";
import { encode, many, one, TicketJson } from "./store-rows.ts";

/** The Ticket operations of the Store. */
export const ticketsOf = (
    sql: SqlClient.SqlClient
): Pick<
    Store["Service"],
    | "ticket"
    | "saveTicket"
    | "tickets"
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

                return sql`INSERT INTO tickets (id, open, body) VALUES (${ticket.id}, ${open}, ${body}) ON CONFLICT (id) DO UPDATE SET open = excluded.open, body = excluded.body`;
            }),
            Effect.asVoid,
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
