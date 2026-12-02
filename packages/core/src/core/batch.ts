// Eval batching: the queue rules of a Thread. Pure functions; the Engine stores what they return.
import type { MandateBasis, Strength } from "./models/mandate.ts";
import type { Thread } from "./models/thread.ts";
import type { Trigger } from "./models/trigger.ts";

/** An Eval expired this many times in a row puts its batch back in the queue; one more records `unavailable`. */
export const MAX_EXPIRIES = 2;

/** Whether a Thread has Triggers that wait for an Eval, or an Eval that runs. */
export const isActive = (thread: Thread): boolean =>
    (thread.queued ?? []).length > 0 || (thread.evaluating ?? []).length > 0;

/** Put a Trigger at the end of the Thread's queue. A Trigger that waits already is not added again. */
export const enqueued = (thread: Thread, triggerId: string): Thread => {
    const queued = thread.queued ?? [];

    return queued.includes(triggerId)
        ? thread
        : { ...thread, queued: [...queued, triggerId] };
};

/** The next batch of a Thread, and the Thread as it is after the claim. */
export interface Claim {
    readonly thread: Thread;
    readonly batch: ReadonlyArray<string>;
}

/** Take every queued Trigger as the next batch. Answers no batch when the queue is empty. */
export const claimed = (thread: Thread): Claim => {
    const batch = thread.queued ?? [];

    if (batch.length === 0) return { thread, batch };

    return { thread: { ...thread, queued: [], evaluating: batch }, batch };
};

/** The Eval of the batch made its Decision: the Thread has no running Eval, and the expiry count starts again. */
export const settled = (thread: Thread): Thread => {
    const { evaluating: _done, expired: _count, ...rest } = thread;

    return rest;
};

/**
 * Put the running batch back at the front of the queue, before Triggers that came later.
 * `expiry` counts an expired Eval; a Policy change or a restart does not count.
 */
export const requeued = (thread: Thread, expiry: boolean): Thread => {
    const batch = thread.evaluating ?? [];
    const waiting = (thread.queued ?? []).filter((id) => !batch.includes(id));
    const { evaluating: _done, ...rest } = thread;
    const expired = (thread.expired ?? 0) + (expiry ? 1 : 0);

    return { ...rest, queued: [...batch, ...waiting], expired };
};

/** Whether one more expiry of this batch records `unavailable`. */
export const outOfRetries = (thread: Thread): boolean =>
    (thread.expired ?? 0) >= MAX_EXPIRIES;

/** A Trigger of a batch that the gate admitted. */
export interface Admitted {
    readonly trigger: Trigger;
    readonly strength: Strength;
    readonly basis: MandateBasis;
    /** For an inferred Trigger: the rules its `when` filters let it match, when the gate could tell. */
    readonly rules?: ReadonlyArray<string>;
    /**
     * For a follow-up that the gate admitted only because its Thread has an open Ticket: why the gate refuses the
     * same event on a Thread without one. Such a Trigger may reach the Thread's Tickets by the rules of a
     * follow-up; no assessment makes it open work.
     */
    readonly refusedAlone?: {
        readonly reason: string;
        readonly detail?: string;
    };
}

/**
 * The primary Trigger of a batch: the one that gives the Eval its strength. An explicit request
 * wins over an inferred candidate, and a candidate that may open work wins over a follow-up that may open none
 * (`refusedAlone`): a person the Policy does not obey cannot make an Eval ignore the event beside their message.
 * Between equals the newest wins, by the time of the event (dsh), not by the order they came in: a Source can
 * deliver an older message after a newer one. Of two with one time, the later in the batch wins.
 *
 * The primary gives the Eval its strength and nothing more: each Trigger of the batch keeps its own gate result,
 * and `policy/judge.ts` (`openStanding`, `attachStanding`) says from it what that Trigger is to the work.
 */
export const primaryOf = (
    admitted: ReadonlyArray<Admitted>
): Admitted | undefined => {
    const explicit = admitted.filter((entry) => entry.strength === "explicit");

    const candidates = admitted.filter(
        (entry) => entry.refusedAlone === undefined
    );

    const pool =
        explicit.length > 0
            ? explicit
            : candidates.length > 0
              ? candidates
              : admitted;

    return pool.reduce<Admitted | undefined>(
        (newest, entry) =>
            newest === undefined ||
            Date.parse(entry.trigger.at) >= Date.parse(newest.trigger.at)
                ? entry
                : newest,
        undefined
    );
};
