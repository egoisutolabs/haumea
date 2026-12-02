// The Journal port on SQLite: the transcript of each Ticket (its messages in order, and the checkpoint that a
// compaction sets), its tool calls (the intent written before a call, and its outcome), and its inbox (the Inputs that
// wait, and the mark of the ones an agent took). The rows of the tables are here too.
import { Effect, Schema, Layer } from "effect";
import { Prompt } from "effect/ai";
import { SqlClient } from "effect/sql";
import { ToolArgs } from "../../agent/tool.ts";
import {
    CallAmbiguous,
    CallBegunTwice,
    Journal,
    mayBeginAgain,
    type CallIntent,
} from "../../agent/journal.ts";

export const MessageJson = Schema.fromJsonString(Prompt.Message);

export const MessagesJson = Schema.fromJsonString(Schema.Array(Prompt.Message));

export const CheckpointRow = Schema.Struct({
    after_seq: Schema.Number,
    body: Schema.String,
});

export const IntentJson = Schema.fromJsonString(
    Schema.Struct({
        id: Schema.String,
        ticketId: Schema.String,
        tool: Schema.String,
        args: ToolArgs,
        replay: Schema.Literals(["safe", "unsafe"]),
        approvalId: Schema.optionalKey(Schema.String),
        at: Schema.optionalKey(Schema.Number),
    })
);

export const OutputJson = Schema.fromJsonString(
    Schema.Struct({
        text: Schema.String,
        isError: Schema.Boolean,
        terminate: Schema.Boolean,
        unknownOutcome: Schema.optionalKey(Schema.Boolean),
        reconciled: Schema.optionalKey(Schema.Literals(["done", "not done"])),
        data: Schema.optionalKey(Schema.Json),
        // Absent in a record of before 2026-12-01, and for a call whose end nobody saw.
        endedAt: Schema.optionalKey(Schema.Number),
    })
);

export const InputJson = Schema.fromJsonString(
    Schema.Struct({
        id: Schema.String,
        text: Schema.String,
        from: Schema.String,
        human: Schema.Boolean,
        context: Schema.optionalKey(Schema.Boolean),
    })
);

export const BodyRow = Schema.Struct({ body: Schema.String });
export const IntentRow = Schema.Struct({ intent: Schema.String });

export const BegunRow = Schema.Struct({
    intent: Schema.String,
    outcome: Schema.NullOr(Schema.String),
});

export const OutcomeRow = Schema.Struct({ outcome: Schema.String });
export const TicketRow = Schema.Struct({ ticket_id: Schema.String });
export const CountRow = Schema.Struct({ n: Schema.Number });

/** Decode the rows of a query. */
export const rows = <A, I>(
    row: Schema.Codec<A, I>,
    result: ReadonlyArray<unknown>
) => Schema.decodeUnknownEffect(Schema.Array(row))(result);

// The next position is one after the highest, not the number of rows: rows can be removed.
export const nextSeq = (
    sql: SqlClient.SqlClient,
    table: "transcript" | "inbox",
    ticketId: string
) =>
    (table === "transcript"
        ? sql`SELECT COALESCE(MAX(seq), -1) + 1 AS n FROM transcript WHERE ticket_id = ${ticketId}`
        : sql`SELECT COALESCE(MAX(seq), -1) + 1 AS n FROM inbox WHERE ticket_id = ${ticketId}`
    ).pipe(
        Effect.flatMap((result) => rows(CountRow, result)),
        Effect.map((counted) => counted[0]?.n ?? 0)
    );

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

/**
 * The tool-call operations of the Journal. A call is a row of its Ticket: the key is `(ticket_id, id)`, and the
 * rows keep the order they were written in (`seq`).
 */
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
        sql
            .withTransaction(
                Effect.gen(function* () {
                    const body = yield* Schema.encodeEffect(IntentJson)(intent);

                    const begun = (yield* rows(
                        BegunRow,
                        yield* sql`SELECT intent, outcome FROM tool_calls WHERE ticket_id = ${intent.ticketId} AND id = ${intent.id}`
                    ))[0];

                    if (begun === undefined) {
                        yield* sql`INSERT INTO tool_calls (ticket_id, id, intent) VALUES (${intent.ticketId}, ${intent.id}, ${body})`;

                        return;
                    }

                    const before = yield* Schema.decodeEffect(IntentJson)(
                        begun.intent
                    );

                    // Only the replay of a cut call writes a second intent; anything else is a defect.
                    if (!mayBeginAgain(before, begun.outcome !== null, intent))
                        return yield* Effect.die(
                            new CallBegunTwice(
                                intent.ticketId,
                                intent.id,
                                intent.tool
                            )
                        );

                    yield* sql`UPDATE tool_calls SET intent = ${body} WHERE ticket_id = ${intent.ticketId} AND id = ${intent.id}`;
                })
            )
            .pipe(Effect.orDie),
    finish: (callId, output, ticketId) =>
        sql
            .withTransaction(
                Effect.gen(function* () {
                    const body = yield* Schema.encodeEffect(OutputJson)(output);

                    if (ticketId !== undefined) {
                        yield* sql`UPDATE tool_calls SET outcome = ${body} WHERE ticket_id = ${ticketId} AND id = ${callId}`;

                        return;
                    }

                    // No Ticket named: the outcome is the one call's that has the id.
                    const holders =
                        yield* sql`SELECT 1 FROM tool_calls WHERE id = ${callId} LIMIT 2`;

                    if (holders.length > 1)
                        return yield* Effect.die(new CallAmbiguous(callId));

                    yield* sql`UPDATE tool_calls SET outcome = ${body} WHERE id = ${callId}`;
                })
            )
            .pipe(Effect.orDie),
    outcome: (ticketId, callId) =>
        sql`SELECT outcome FROM tool_calls WHERE ticket_id = ${ticketId} AND id = ${callId} AND outcome IS NOT NULL`.pipe(
            Effect.flatMap((result) => rows(OutcomeRow, result)),
            Effect.flatMap((found) =>
                found[0] === undefined
                    ? Effect.succeed(undefined)
                    : Schema.decodeEffect(OutputJson)(found[0].outcome)
            ),
            Effect.orDie
        ),
    intent: (ticketId, callId) =>
        sql`SELECT intent FROM tool_calls WHERE ticket_id = ${ticketId} AND id = ${callId}`.pipe(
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
        sql`SELECT intent FROM tool_calls WHERE json_extract(intent, '$.tool') = ${tool} AND COALESCE(json_extract(intent, '$.at'), 0) >= ${since} ORDER BY seq`.pipe(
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
        sql`SELECT intent FROM tool_calls WHERE ticket_id = ${ticketId} AND outcome IS NULL ORDER BY seq`.pipe(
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
