// A Thread: the Triggers of one conversation or event stream, the Tickets on it, and its Eval queue.
import { Schema } from "effect";

/**
 * How an open Ticket is on a Thread. A participant takes the Thread's messages as follow-ups and owns them; a
 * context follower reads them only as information.
 */
export const Role = Schema.Literals(["participant", "context"]);

export type Role = typeof Role.Type;

/** Triggers in time order, the Tickets on the Thread (`packages/core/src/core/membership.ts` writes them), and its Eval queue. */
export const Thread = Schema.Struct({
    key: Schema.String,
    triggerIds: Schema.Array(Schema.String),
    /** The open Tickets on this Thread, each with its role. */
    members: Schema.Record(Schema.String, Role),
    /** The Tickets that ended on this Thread, newest last, at most `MAX_ENDED`. An Eval may reopen one by an attach. */
    ended: Schema.Array(Schema.String),
    /** Triggers that wait for the next Eval of the Thread, oldest first. */
    queued: Schema.optionalKey(Schema.Array(Schema.String)),
    /** The batch of the Eval that runs now. A restart puts it back in the queue. */
    evaluating: Schema.optionalKey(Schema.Array(Schema.String)),
    /** How many Evals of this batch expired in a row. */
    expired: Schema.optionalKey(Schema.Number),
    /**
     * The last close its Source told of, such as a merged pull request. A Ticket that binds the Thread after the
     * close (its Eval ran while the close came) takes it from here.
     */
    closed: Schema.optionalKey(
        Schema.Struct({
            at: Schema.String,
            outcome: Schema.Literals(["merged", "closed"]),
        })
    ),
});

export type Thread = typeof Thread.Type;
