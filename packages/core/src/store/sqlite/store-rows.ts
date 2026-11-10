// The rows of the Store's tables: each record is one JSON document in a `body` column.
import { Effect, Schema } from "effect";
import { Decision } from "../../core/models/decision.ts";
import { Disposition } from "../../core/models/disposition.ts";
import { Thread } from "../../core/models/thread.ts";
import { Ticket } from "../../core/models/ticket.ts";
import { Trigger } from "../../core/models/trigger.ts";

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
