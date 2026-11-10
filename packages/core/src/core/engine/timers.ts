// The timers a Ticket's steps set: each kind with its id and its payload, in one place. `apply` sets and cancels them;
// their handlers decode them. The ids are the stored ones, so a timer set before this table still fires.
import { Effect, Schema } from "effect";
import type { Timers } from "../timers.ts";

/** One kind of Ticket timer: its name, how its id is built, and the schema of its payload. */
export interface TicketTimer<A, Keys extends ReadonlyArray<string>> {
    readonly kind: string;
    readonly id: (...keys: Keys) => string;
    readonly payload: Schema.Codec<A, string>;
}

const timer = <A, Keys extends ReadonlyArray<string>>(
    kind: string,
    id: (...keys: Keys) => string,
    payload: Schema.Codec<A, string>
): TicketTimer<A, Keys> => ({ kind, id, payload });

/** A wait that a `ready` Report started: the Ticket and the `at` of that Report. */
const WaitDue = Schema.fromJsonString(
    Schema.Struct({ ticketId: Schema.String, since: Schema.String })
);

export type WaitDue = typeof WaitDue.Type;

/** The payload of a `watch` timer. */
export const WatchDue = Schema.fromJsonString(
    Schema.Struct({ ticketId: Schema.String, watchId: Schema.String })
);

/** The acknowledgement a Ticket holds until it speaks, or until its time. */
const HeldAcknowledgement = Schema.fromJsonString(
    Schema.Struct({ ticketId: Schema.String, text: Schema.String })
);

export const TicketTimers = {
    /** Posts the held acknowledgement of a Ticket that has not spoken yet. */
    acknowledge: timer(
        "acknowledge",
        (ticketId: string) => `ack:${ticketId}`,
        HeldAcknowledgement
    ),
    /** Ends the wait of a verifying Ticket: a person is asked one time. */
    verify: timer(
        "verify",
        (ticketId: string) => `verify:${ticketId}`,
        WaitDue
    ),
    /** The next poll of a watch. Its handler is the Executor's (`executor/polls.ts`), which owns the tools. */
    watch: timer(
        "watch",
        (ticketId: string, watchId: string) => `watch:${ticketId}:${watchId}`,
        WatchDue
    ),
} as const;

/** The timer kind of a watch's next poll, for the Executor's handler set. */
export const WATCH = TicketTimers.watch.kind;

/** Set a Ticket timer at `at` (epoch ms). A timer with the same id is replaced. */
export const setTimer = <A, Keys extends ReadonlyArray<string>>(
    timers: Timers["Service"],
    of: TicketTimer<A, Keys>,
    keys: Keys,
    payload: A,
    at: number
) =>
    Schema.encodeEffect(of.payload)(payload).pipe(
        Effect.orDie,
        Effect.flatMap((encoded) =>
            timers.schedule({
                id: of.id(...keys),
                kind: of.kind,
                at,
                payload: encoded,
            })
        )
    );

/** Remove a Ticket timer. */
export const cancelTimer = <A, Keys extends ReadonlyArray<string>>(
    timers: Timers["Service"],
    of: TicketTimer<A, Keys>,
    keys: Keys
) => timers.cancel(of.id(...keys));

/** The payload of a fired timer, when it is one of this kind. */
export const decodeTimer = <A, Keys extends ReadonlyArray<string>>(
    of: TicketTimer<A, Keys>,
    payload: string
) => Schema.decodeUnknownOption(of.payload)(payload);
