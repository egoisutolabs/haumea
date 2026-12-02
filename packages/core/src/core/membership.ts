// Thread membership: which Tickets a Thread's messages reach, and how. Pure steps over a Ticket and a Thread, which
// change both records together, so a Ticket's `threads` and the Thread's `members` agree for every open Ticket. The
// Engine stores what they return. The Thread's member map, including the Tickets visible to an Eval, is read and
// updated here.
import type { Role, Thread } from "./models/thread.ts";
import type { Ticket } from "./models/ticket.ts";

/** How the Ticket is on the Thread, if it is an open member. */
export const roleIn = (thread: Thread, ticketId: string): Role | undefined =>
    thread.members[ticketId];

/** The open Tickets on the Thread, each with its role: whom a message of the Thread reaches. */
export const members = (
    thread: Thread
): ReadonlyArray<readonly [string, Role]> => Object.entries(thread.members);

/** The open Tickets that take part in the Thread: not the context followers. */
export const participants = (thread: Thread): ReadonlyArray<string> =>
    members(thread).flatMap(([id, role]) =>
        role === "participant" ? [id] : []
    );

/** The Tickets an Eval of the Thread sees: its participants, then the ended ones it remembers. */
export const toAssess = (thread: Thread): ReadonlyArray<string> => {
    const open = participants(thread);

    return [...open, ...thread.ended.filter((id) => !open.includes(id))];
};

/** Set or remove one Ticket's role in the Thread's member map. */
export const withMember = (
    thread: Thread,
    ticketId: string,
    role: Role | undefined
): Thread => {
    const others = Object.entries(thread.members).filter(
        ([id]) => id !== ticketId
    );

    return {
        ...thread,
        members: Object.fromEntries(
            role === undefined ? others : [...others, [ticketId, role]]
        ),
    };
};

/** How many ended Tickets a Thread remembers for its Evals. */
export const MAX_ENDED = 5;

/**
 * How many of its newest Triggers a Thread remembers. A Thread such as a Datadog monitor gets events for as long as
 * haumea runs, and its record is written whole at each one; the Triggers themselves stay stored.
 */
export const THREAD_HISTORY = 500;

/** The Thread after a new Trigger arrived on it. */
export const received = (thread: Thread, triggerId: string): Thread => ({
    ...thread,
    triggerIds: [...thread.triggerIds, triggerId].slice(-THREAD_HISTORY),
});

/** A Thread with no Triggers and no Tickets. */
export const emptyThread = (key: string): Thread => ({
    key,
    triggerIds: [],
    members: {},
    ended: [],
});

/** A Ticket and a Thread after a membership step. The Engine saves both. */
export interface Membership {
    readonly ticket: Ticket;
    readonly thread: Thread;
}

const withKey = (ticket: Ticket, key: string): Ticket =>
    ticket.threads.includes(key)
        ? ticket
        : { ...ticket, threads: [...ticket.threads, key] };

/**
 * The Ticket takes part in the Thread: it opened on it, or an Eval attached a message of it. A context follower
 * becomes a participant, and an ended Ticket that an attach reopens leaves the ended list.
 */
export const join = (ticket: Ticket, thread: Thread): Membership => ({
    ticket: withKey(ticket, thread.key),
    thread: {
        ...withMember(thread, ticket.id, "participant"),
        ended: thread.ended.filter((id) => id !== ticket.id),
    },
});

/**
 * The Ticket follows the Thread for context, such as the monitor of its alert. A Ticket that is on the Thread
 * already keeps its role. Answers `undefined` when nothing changes.
 */
export const follow = (
    ticket: Ticket,
    thread: Thread
): Membership | undefined =>
    ticket.threads.includes(thread.key) ||
    roleIn(thread, ticket.id) !== undefined
        ? undefined
        : {
              ticket: withKey(ticket, thread.key),
              thread: withMember(thread, ticket.id, "context"),
          };

/**
 * The Ticket's agent drops a Thread that it joined or followed. It cannot drop the Thread it opened on (its
 * first), or one that its Source bound to it, such as its pull request (dsh): the Source's follow would stay
 * without the membership. Answers `undefined` when the Ticket is not on the Thread, or may not drop it.
 */
export const leave = (ticket: Ticket, thread: Thread): Membership | undefined =>
    ticket.threads[0] === thread.key ||
    (ticket.follows ?? []).some((follow) => follow.thread === thread.key)
        ? undefined
        : unsubscribed(ticket, thread);

/** The Ticket without its follow of a Thread, when it has one. */
const withoutFollow = (ticket: Ticket, key: string): Ticket =>
    ticket.follows === undefined
        ? ticket
        : {
              ...ticket,
              follows: ticket.follows.filter((follow) => follow.thread !== key),
          };

/**
 * A person takes the Ticket off a Thread, whichever it is, also the one it opened on (dsh `unsubscribe`): its
 * messages reach the Ticket no more, and a follow of the Thread ends with it. Answers `undefined` when the Ticket
 * is not on the Thread.
 */
export const unsubscribed = (
    ticket: Ticket,
    thread: Thread
): Membership | undefined =>
    !ticket.threads.includes(thread.key)
        ? undefined
        : {
              ticket: withoutFollow(
                  {
                      ...ticket,
                      threads: ticket.threads.filter(
                          (key) => key !== thread.key
                      ),
                  },
                  thread.key
              ),
              thread: withMember(thread, ticket.id, undefined),
          };

/**
 * The Ticket ended: its messages no longer reach it. A participant goes to the Thread's ended list (newest last,
 * the last `MAX_ENDED`), so an Eval can reopen it; a context follower just leaves.
 */
export const ended = (ticketId: string, thread: Thread): Thread => {
    const role = roleIn(thread, ticketId);
    const left = withMember(thread, ticketId, undefined);

    if (role !== "participant") return left;

    return {
        ...left,
        ended: [
            ...thread.ended.filter((id) => id !== ticketId),
            ticketId,
        ].slice(-MAX_ENDED),
    };
};
