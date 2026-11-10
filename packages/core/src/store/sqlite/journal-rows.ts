// The rows of the Journal's tables: the JSON of each record, the shape of each query's rows, and the next position.
import { Effect, Schema } from "effect";
import { Prompt } from "effect/ai";
import type { SqlClient } from "effect/sql";
import { ToolArgs } from "../../agent/tool.ts";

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
