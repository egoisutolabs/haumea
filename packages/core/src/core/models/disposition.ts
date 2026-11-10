// A Disposition: what became of a person's message that reached Tickets.
import { Schema } from "effect";

/** A Ticket that handed back a message, and why. */
export const HandBack = Schema.Struct({
    ticketId: Schema.String,
    reason: Schema.String,
});

export type HandBack = typeof HandBack.Type;

/**
 * What became of a person's message that reached Tickets: the Tickets that own it now, and the
 * Tickets that handed it back. A message that no Ticket owns goes to a fresh Eval.
 */
export const Disposition = Schema.Struct({
    triggerId: Schema.String,
    owners: Schema.Array(Schema.String),
    handedBack: Schema.Array(HandBack),
    /**
     * The Tickets that ended after their agent read the message, with how they ended: the message is resolved
     * by that work (invariant 1). A message the Ticket let go of is a hand-back instead.
     */
    resolved: Schema.optionalKey(
        Schema.Array(
            Schema.Struct({
                ticketId: Schema.String,
                outcome: Schema.String,
                at: Schema.String,
            })
        )
    ),
});

export type Disposition = typeof Disposition.Type;
