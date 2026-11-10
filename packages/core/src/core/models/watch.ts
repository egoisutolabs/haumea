// A watch: the host polls a read-only tool for a Ticket until a condition holds (as Claude Code's Monitor), then wakes
// the agent with one Input. Design: notes, "rule filters and watches", part B.
import { Schema } from "effect";

/** A condition on a poll's result, checked by the host as data, with no model. */
export type Condition =
    | { readonly path: string; readonly equals: Schema.Json }
    | { readonly path: string; readonly in: ReadonlyArray<Schema.Json> }
    | { readonly path: string; readonly exists: boolean }
    | { readonly contains: string }
    | { readonly changed: boolean }
    | { readonly all: ReadonlyArray<Condition> }
    | { readonly any: ReadonlyArray<Condition> };

export const Condition: Schema.Codec<Condition> = Schema.Union([
    Schema.Struct({ path: Schema.String, equals: Schema.Json }),
    Schema.Struct({ path: Schema.String, in: Schema.Array(Schema.Json) }),
    Schema.Struct({ path: Schema.String, exists: Schema.Boolean }),
    Schema.Struct({ contains: Schema.String }),
    Schema.Struct({ changed: Schema.Boolean }),
    Schema.Struct({
        all: Schema.Array(
            Schema.suspend((): Schema.Codec<Condition> => Condition)
        ),
    }),
    Schema.Struct({
        any: Schema.Array(
            Schema.suspend((): Schema.Codec<Condition> => Condition)
        ),
    }),
]);

/** One poll's result, as the watch keeps it: the call id the agent can cite, and the result text. */
export const PollResult = Schema.Struct({
    callId: Schema.String,
    text: Schema.String,
});

export const Watch = Schema.Struct({
    /** Unique in its Ticket, such as `w1`. */
    id: Schema.String,
    tool: Schema.String,
    args: Schema.Record(Schema.String, Schema.Json),
    /** Seconds between polls. */
    every: Schema.Number,
    /** Without a condition, the watch ends at its deadline with the last result ("check again in N minutes"). */
    until: Schema.optionalKey(Condition),
    /** When the watch ends whatever the result, ISO time. */
    deadline: Schema.String,
    /** What the watch is for, in the agent's words. */
    note: Schema.String,
    /** Polls that answered, failed or not. */
    polls: Schema.Number,
    /** Failed polls in a row. */
    failures: Schema.Number,
    /** The hash of the first result, for `changed`. */
    firstHash: Schema.optionalKey(Schema.String),
    last: Schema.optionalKey(PollResult),
    at: Schema.String,
});

export type Watch = typeof Watch.Type;

/** What the agent asks for when it sets a watch. */
export interface WatchSpec {
    readonly tool: string;
    readonly args: Readonly<Record<string, Schema.Json>>;
    readonly every: number;
    readonly until?: Condition;
    readonly minutes: number;
    readonly note: string;
}
