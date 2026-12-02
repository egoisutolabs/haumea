// Who owns a message (invariant 1: acknowledged input cannot disappear). A message is owned by the Tickets that took
// it, handed back by a Ticket at most once, resolved by a Ticket that ended after reading it, and goes to a fresh Eval
// when it leaves its last owner unsettled. The steps are pure; the Engine keeps the transaction and the Eval queue.
import type { Decision } from "./models/decision.ts";
import type { Ticket } from "./models/ticket.ts";
import type { Disposition } from "./models/disposition.ts";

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

const empty = (triggerId: string): Disposition => ({
    triggerId,
    owners: [],
    handedBack: [],
});

/** The message belongs to these Tickets too. */
export const own = (
    before: Disposition | undefined,
    triggerId: string,
    owners: ReadonlyArray<string>
): Disposition => {
    const base = before ?? empty(triggerId);

    return {
        ...base,
        owners: Array.from(new Set([...base.owners, ...owners])),
    };
};

/** A Ticket never gets back a message that it handed back. */
export const mayTake = (
    disposition: Disposition | undefined,
    ticketId: string
): boolean =>
    !(disposition?.handedBack ?? []).some(
        (entry) => entry.ticketId === ticketId
    );

/** A message leaving a Ticket: the record after it, and whether the message goes to a fresh Eval. */
export interface Release {
    readonly disposition: Disposition;
    readonly toEval: boolean;
}

/**
 * The Ticket gives back a message it owns, with its reason, one time. The message goes to Eval when no Ticket owns
 * it any more and no Decision settled it (`settled`). Answers `undefined` when the Ticket does not own it.
 */
export const release = (
    before: Disposition | undefined,
    ticketId: string,
    reason: string,
    settled: boolean
): Release | undefined => {
    if (before === undefined || !before.owners.includes(ticketId))
        return undefined;

    const owners = before.owners.filter((id) => id !== ticketId);

    return {
        disposition: {
            ...before,
            owners,
            handedBack: [...before.handedBack, { ticketId, reason }],
        },
        toEval: owners.length === 0 && !settled,
    };
};

/**
 * An ended Ticket resolved a message it owned and read, with its outcome. A resolved message stays owned by the
 * Ticket that resolved it, so no Eval takes it again. Answers `undefined` when the Ticket does not own it.
 */
export const resolve = (
    before: Disposition | undefined,
    ticketId: string,
    outcome: string,
    at: string
): Disposition | undefined =>
    before === undefined || !before.owners.includes(ticketId)
        ? undefined
        : {
              ...before,
              resolved: [...(before.resolved ?? []), { ticketId, outcome, at }],
          };
