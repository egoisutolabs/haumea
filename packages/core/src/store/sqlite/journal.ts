// The Journal port on SQLite: transcripts, tool-call intents and outcomes, and the inbox of each Ticket.
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { Journal } from "../../agent/journal.ts";
import { toolCalls } from "./journal-calls.ts";
import { inboxes } from "./journal-inbox.ts";
import { transcripts } from "./journal-transcript.ts";

/** The Journal. Each write is one statement, so a crash leaves each record whole. */
export const SqliteJournal = Layer.effect(
    Journal,
    Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        return {
            ...transcripts(sql),
            ...toolCalls(sql),
            ...inboxes(sql),
            clear: (ticketId) =>
                sql
                    .withTransaction(
                        Effect.gen(function* () {
                            const removed = [
                                yield* sql`DELETE FROM transcript WHERE ticket_id = ${ticketId} RETURNING 1 AS n`,
                                yield* sql`DELETE FROM transcript_checkpoint WHERE ticket_id = ${ticketId} RETURNING 1 AS n`,
                                yield* sql`DELETE FROM tool_calls WHERE ticket_id = ${ticketId} RETURNING 1 AS n`,
                                yield* sql`DELETE FROM inbox WHERE ticket_id = ${ticketId} RETURNING 1 AS n`,
                            ];

                            return removed.some((rows) => rows.length > 0);
                        })
                    )
                    .pipe(Effect.orDie),
        };
    })
);
