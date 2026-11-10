// The tool calls of each Ticket on SQLite: the intent written before a call, and its outcome.
import { Effect, Schema } from "effect";
import type { SqlClient } from "effect/sql";
import type { CallIntent, Journal } from "../../agent/journal.ts";
import {
    IntentJson,
    IntentRow,
    OutcomeRow,
    OutputJson,
    rows,
} from "./journal-rows.ts";

/** The tool-call operations of the Journal. */
export const toolCalls = (
    sql: SqlClient.SqlClient
): Pick<
    Journal["Service"],
    | "begin"
    | "finish"
    | "outcome"
    | "intent"
    | "used"
    | "unfinished"
    | "callsOfTool"
> => ({
    begin: (intent) =>
        Schema.encodeEffect(IntentJson)(intent).pipe(
            Effect.flatMap(
                (body) =>
                    sql`INSERT INTO tool_calls (id, ticket_id, intent) VALUES (${intent.id}, ${intent.ticketId}, ${body}) ON CONFLICT (id) DO NOTHING`
            ),
            Effect.asVoid,
            Effect.orDie
        ),
    finish: (callId, output) =>
        Schema.encodeEffect(OutputJson)(output).pipe(
            Effect.flatMap(
                (body) =>
                    sql`UPDATE tool_calls SET outcome = ${body} WHERE id = ${callId}`
            ),
            Effect.asVoid,
            Effect.orDie
        ),
    outcome: (callId) =>
        sql`SELECT outcome FROM tool_calls WHERE id = ${callId} AND outcome IS NOT NULL`.pipe(
            Effect.flatMap((result) => rows(OutcomeRow, result)),
            Effect.flatMap((found) =>
                found[0] === undefined
                    ? Effect.succeed(undefined)
                    : Schema.decodeEffect(OutputJson)(found[0].outcome)
            ),
            Effect.orDie
        ),
    intent: (callId) =>
        sql`SELECT intent FROM tool_calls WHERE id = ${callId}`.pipe(
            Effect.flatMap((result) => rows(IntentRow, result)),
            Effect.flatMap(
                (
                    found
                ): Effect.Effect<CallIntent | undefined, Schema.SchemaError> =>
                    found[0] === undefined
                        ? Effect.succeed(undefined)
                        : Schema.decodeEffect(IntentJson)(found[0].intent)
            ),
            Effect.orDie
        ),
    used: (ticketId) =>
        sql`SELECT 1 FROM tool_calls WHERE ticket_id = ${ticketId} LIMIT 1`.pipe(
            Effect.map((found) => found.length > 0),
            Effect.orDie
        ),
    callsOfTool: (tool, since) =>
        sql`SELECT intent FROM tool_calls WHERE json_extract(intent, '$.tool') = ${tool} AND COALESCE(json_extract(intent, '$.at'), 0) >= ${since} ORDER BY rowid`.pipe(
            Effect.flatMap((result) => rows(IntentRow, result)),
            Effect.flatMap((found) =>
                Effect.forEach(
                    found,
                    (row): Effect.Effect<CallIntent, Schema.SchemaError> =>
                        Schema.decodeEffect(IntentJson)(row.intent)
                )
            ),
            Effect.orDie
        ),
    unfinished: (ticketId) =>
        sql`SELECT intent FROM tool_calls WHERE ticket_id = ${ticketId} AND outcome IS NULL ORDER BY rowid`.pipe(
            Effect.flatMap((result) => rows(IntentRow, result)),
            Effect.flatMap((found) =>
                Effect.forEach(
                    found,
                    (row): Effect.Effect<CallIntent, Schema.SchemaError> =>
                        Schema.decodeEffect(IntentJson)(row.intent)
                )
            ),
            Effect.orDie
        ),
});
