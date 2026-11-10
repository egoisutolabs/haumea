// When a message leaves a Ticket: the rules of message ownership that read only a record.
import type { Decision } from "../models/decision.ts";
import type { Ticket } from "../models/ticket.ts";

/**
 * A message is settled apart from the Ticket that gives it back when an Eval decided it as a stop: it was the
 * request that ended the work. A Decision that routed it to that Ticket (accept, attach) or ignored it does not
 * settle it, so it goes to Eval again.
 */
export const settles = (decision: Decision | undefined): boolean =>
    decision?.kind === "stop";

/** The message a Ticket was opened for stays with it: the Ticket's own outcome answers it. */
export const isOrigin = (ticket: Ticket, triggerId: string): boolean =>
    ticket.originTriggerId === triggerId;
