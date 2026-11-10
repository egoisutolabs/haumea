// What haumea did lately, newest first, for the dashboard's Overview: each message it judged and what it decided,
// each Report of a Ticket, each Ticket that ended. And what the models cost since the start. Both only read.
import { Effect, Layer } from "effect";
import type { Decision } from "../core/models/decision.ts";
import type { Ticket } from "../core/models/ticket.ts";
import type { Trigger } from "../core/models/trigger.ts";
import { Store } from "../core/ports.ts";
import { ModelUsage } from "../llm-usage.ts";
import { routesOn } from "./route.ts";

/** How many entries one answer holds, and the most characters of one text. */
export const ACTIVITY_SHOWN = 60;

const TEXT_CHARS = 280;

/** One thing haumea did, for a person to read in a list. */
export interface ActivityEntry {
    readonly id: string;
    /** When, in epoch milliseconds. */
    readonly at: number;
    readonly kind: "decision" | "report" | "ended";
    /** The Decision's kind, the Report's state or the Ticket's outcome. */
    readonly state: string;
    readonly title: string;
    readonly text: string;
    /** Who sent the message of a Decision. */
    readonly actor?: string | undefined;
    readonly source?: string | undefined;
    readonly ticketId?: string | undefined;
}

const cut = (text: string): string =>
    text.length <= TEXT_CHARS ? text : `${text.slice(0, TEXT_CHARS)}…`;

const time = (at: string): number => {
    const parsed = Date.parse(at);

    return Number.isNaN(parsed) ? 0 : parsed;
};

const newestFirst = (left: { at: number }, right: { at: number }) =>
    right.at - left.at;

/** The Reports and the ends of the Tickets as entries. */
export const ticketEntries = (
    tickets: ReadonlyArray<Ticket>
): ReadonlyArray<ActivityEntry> =>
    tickets.flatMap((ticket) => [
        ...ticket.reports.map((report, index): ActivityEntry => ({
            id: `${ticket.id}:report:${index}`,
            at: time(report.at),
            kind: "report",
            state: report.state,
            title: ticket.title,
            text: cut(report.text),
            ticketId: ticket.id,
        })),
        ...(ticket.ended === undefined
            ? []
            : [
                  {
                      id: `${ticket.id}:ended`,
                      at: time(ticket.ended.at),
                      kind: "ended" as const,
                      state: ticket.ended.outcome,
                      title: ticket.title,
                      text: `Ended by the ${ticket.ended.by}.`,
                      ticketId: ticket.id,
                  },
              ]),
    ]);

/** One Decision as an entry: the message it judged is the title, the reason is the text. */
export const decisionEntry = (
    decision: Decision,
    trigger: Trigger | undefined
): ActivityEntry => ({
    id: decision.id,
    at: time(decision.at),
    kind: "decision",
    state: decision.kind,
    title: cut(trigger?.text ?? decision.triggerId),
    text: cut(decision.reason),
    actor: trigger?.actor.name ?? trigger?.actor.id,
    source: trigger?.source,
    ticketId: decision.ticketId,
});

/** The routes, for a dashboard that listens on `port`. */
export const activityRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const store = yield* Store;
            const usage = yield* ModelUsage;
            const route = routesOn(port);

            const activity = Effect.gen(function* () {
                // The feed shows the newest entries, so it reads the newest records only: the open Tickets, the
                // Tickets that ended last, and the newest Decisions of every Thread.
                const tickets = [
                    ...(yield* store.recentEnded(ACTIVITY_SHOWN)),
                    ...(yield* store.openTickets),
                ];

                const decisions = (yield* store.recentDecisions(ACTIVITY_SHOWN))
                    .map((decision) => ({ decision, at: time(decision.at) }))
                    .sort(newestFirst)
                    .slice(0, ACTIVITY_SHOWN);

                // Only the Triggers of the Decisions that are shown are read.
                const judged = yield* Effect.forEach(
                    decisions,
                    ({ decision }) =>
                        Effect.map(
                            store.trigger(decision.triggerId),
                            (trigger) => decisionEntry(decision, trigger)
                        )
                );

                return [...judged, ...ticketEntries(tickets)]
                    .sort(newestFirst)
                    .slice(0, ACTIVITY_SHOWN);
            });

            return Layer.mergeAll(
                route("GET", "/api/activity", () => activity),
                route("GET", "/api/usage", () => usage.snapshot)
            );
        })
    );
