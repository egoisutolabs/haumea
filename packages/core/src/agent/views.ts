// Views: bounded text pages of the domain state that agents read through host tools.
import { Effect } from "effect";
import { waitingOf } from "../core/stage.ts";
import { isOpen, type Ticket } from "../core/models/ticket.ts";
import type { Store } from "../core/ports.ts";

/** How many recent messages and Decisions a Thread page shows. */
export const THREAD_WINDOW = 20;

/** How many recent Tickets the Tickets page shows. */
export const TICKETS_WINDOW = 30;

/**
 * A page of one Thread: its recent messages, and the host's Decisions on them with their reasons. For the agent of
 * a Ticket (`forTicket`), not the Decisions about another Ticket: what the host decided for other work is not
 * this agent's to read (dsh redacts it from a worker). A Decision that names no Ticket, such as why a message of
 * this conversation was ignored, stays: the agent uses it to answer a person who asks about that message.
 */
export const describeThread = (
    store: Store["Service"],
    key: string,
    forTicket?: string
) =>
    Effect.gen(function* () {
        const thread = yield* store.thread(key);

        if (thread === undefined) return `Thread ${key}: no record.`;

        const ids = thread.triggerIds.slice(-THREAD_WINDOW);
        const triggers = yield* Effect.forEach(ids, (id) => store.trigger(id));

        const lines = triggers.flatMap((trigger) =>
            trigger === undefined
                ? []
                : [
                      `- ${trigger.at} [${trigger.id}] ${trigger.actor.name ?? (trigger.actor.id || trigger.source)}: ${trigger.text.slice(0, 500)}`,
                  ]
        );

        const recent = (yield* store.decisions(key)).slice(-THREAD_WINDOW);

        const decisions =
            forTicket === undefined
                ? recent
                : recent.filter(
                      (decision) =>
                          decision.ticketId === undefined ||
                          decision.ticketId === forTicket
                  );

        const hidden = recent.length - decisions.length;

        const decided = decisions.map(
            (decision) =>
                `- ${decision.at} ${decision.kind} (message ${decision.triggerId}): ${decision.reason}`
        );

        return [
            `Thread ${key}`,
            `Messages, oldest first:\n${lines.join("\n") || "none"}`,
            `Decisions of the host on this Thread:\n${decided.join("\n") || "none"}`,
            ...(hidden > 0
                ? [
                      `(${hidden} decision${hidden === 1 ? "" : "s"} about other work ${hidden === 1 ? "is" : "are"} not shown.)`,
                  ]
                : []),
        ].join("\n");
    });

/** One line of a Ticket: id, state, title, Threads and its latest Report. */
export const ticketLine = (ticket: Ticket): string => {
    const latest = ticket.reports[ticket.reports.length - 1];

    const waiting = waitingOf(ticket);

    const state = isOpen(ticket)
        ? `open, waits for ${waiting.on}: ${waiting.action}`
        : `ended ${ticket.ended?.outcome}`;

    const said =
        latest === undefined
            ? ""
            : ` | last report: ${latest.text.slice(0, 200)}`;

    // A call that a person checked no longer needs an agent's attention.
    const uncertain = (ticket.uncertain ?? [])
        .filter((entry) => entry.checkedAt === undefined)
        .map((entry) => `${entry.tool} ${entry.callId}`)
        .join(", ");

    const unknown =
        uncertain === "" ? "" : ` | unknown outcome, check: ${uncertain}`;

    return `- ${ticket.id} (${state}) "${ticket.title}" on ${ticket.threads.join(", ")}${said}${unknown}`;
};

/** A page of the recent Tickets, open ones first. */
export const describeTickets = (store: Store["Service"]) =>
    Effect.map(
        Effect.all([store.openTickets, store.recentEnded(TICKETS_WINDOW)]),
        ([open, ended]) => {
            const shown = [...open, ...ended.slice(-TICKETS_WINDOW)].slice(
                0,
                TICKETS_WINDOW
            );

            return shown.length === 0
                ? "No Tickets yet."
                : shown.map(ticketLine).join("\n");
        }
    );
