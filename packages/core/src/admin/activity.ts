// What haumea did lately, newest first, for the dashboard's Overview: each message it judged and what it decided,
// each Report of a Ticket, each Ticket that ended. And what the models cost since the start. Both only read.
import { Effect, Layer } from "effect";
import type { Decision } from "../core/models/decision.ts";
import type { Ticket } from "../core/models/ticket.ts";
import type { Trigger } from "../core/models/trigger.ts";
import { reasonText, refusalSentence } from "../core/policy/reasons.ts";
import { Store } from "../core/ports.ts";
import { ModelUsage } from "../llm/usage.ts";
import { policySection } from "./policy-section.ts";
import { routesOn } from "./route.ts";

// The record of one activity entry: what the dashboard lists and what a plugin's activity hook gets.

/**
 * The kinds of entries. The dashboard's list holds the first three, and `judging` entries next to them
 * (`JudgingEntry`). A plugin's activity hook also gets `opened`, `approval` and `uncertain`
 * (`plugins/activity.ts`).
 */
export type ActivityKind =
    | "decision"
    | "report"
    | "ended"
    | "opened"
    | "approval"
    | "uncertain";

/** One thing haumea did, for a person to read in a list. */
export interface ActivityEntry {
    readonly id: string;
    /** When, in epoch milliseconds. */
    readonly at: number;
    readonly kind: ActivityKind;
    /** The Decision's kind, the Report's state, the Ticket's outcome, or the state its own kind names. */
    readonly state: string;
    readonly title: string;
    readonly text: string;
    /** Who sent the message of a Decision, or who asked for an opened Ticket. */
    readonly actor?: string | undefined;
    readonly source?: string | undefined;
    readonly ticketId?: string | undefined;
    /** The message a Decision judged: what a person names to have it judged again. */
    readonly triggerId?: string | undefined;
    /** The Policy's code of a refusal, when the Decision's reason is one. `text` is its sentence. */
    readonly code?: string | undefined;
    /** The tool of an Approval or of a call with an unknown outcome. Never its arguments. */
    readonly tool?: string | undefined;
    /** The id of a call with an unknown outcome. */
    readonly callId?: string | undefined;
    /** The section of the dashboard's Policy page that decides a refusal: `work` or `people`. */
    readonly policy?: "work" | "people" | undefined;
    /** What the model said about the message, when the Policy decided otherwise. */
    readonly assessed?: string | undefined;
}

// The read of the entries, and the route.

/** How many entries one answer holds, and the most characters of one text. */
export const ACTIVITY_SHOWN = 60;

const TEXT_CHARS = 280;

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
    tickets: ReadonlyArray<Ticket>,
    since = 0
): ReadonlyArray<ActivityEntry> =>
    tickets.flatMap((ticket) => [
        ...ticket.reports.flatMap((report, index): ActivityEntry[] =>
            time(report.at) < since
                ? []
                : [
                      {
                          id: `${ticket.id}:report:${index}`,
                          at: time(report.at),
                          kind: "report",
                          state: report.state,
                          title: ticket.title,
                          text: cut(report.text),
                          ticketId: ticket.id,
                      },
                  ]
        ),
        ...(ticket.ended === undefined || time(ticket.ended.at) < since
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

/** What a person does about a message that haumea could not judge. haumea does not judge it again by itself. */
export const NOT_JUDGED =
    "The message was not judged, and haumea does not judge it again by itself. When the cause is gone, send it again, or choose Judge again in the dashboard.";

/**
 * Why a message was not judged, as a sentence: the reason without the error class names of an older record
 * (`AssessorError: effect/ai/...: TransportError: `), then what to do.
 */
export const unavailableText = (reason: string): string => {
    const plain = reason
        .replace(/^(?:(?:\w+Error|[\w.]+\/[\w/.]+|\w+\.\w+): )+/, "")
        .trim();

    return `${plain === "" ? "The model did not answer." : plain} ${NOT_JUDGED}`;
};

/** One judgment as an entry. Its id includes its time so judging again makes a new entry. */
export const decisionEntry = (
    decision: Decision,
    trigger: Trigger | undefined
): ActivityEntry => {
    // A refusal of the Policy is recorded as a code: a person reads its sentence, whole, and the code stays.
    const said = refusalSentence(decision.reason, trigger, decision.detail);

    const entry: ActivityEntry = {
        id: `${decision.id}:decision:${time(decision.at)}`,
        at: time(decision.at),
        kind: "decision",
        state: decision.kind,
        title: cut(trigger?.text ?? decision.triggerId),
        text:
            decision.kind === "unavailable"
                ? unavailableText(cut(decision.reason))
                : (said ?? cut(decision.reason)),
        actor: trigger?.actor.name ?? trigger?.actor.id,
        source: trigger?.source,
        ticketId: decision.ticketId,
        triggerId: decision.triggerId,
        assessed: decision.assessed?.reason,
    };

    return said === undefined
        ? entry
        : {
              ...entry,
              code: decision.reason,
              policy: policySection(decision.reason),
          };
};

/**
 * A message that haumea stored and did not decide yet, in the dashboard's list. It is no entry of a plugin's
 * activity hook: nothing happened yet that a record tells.
 */
export type JudgingEntry = Omit<ActivityEntry, "kind"> & {
    readonly kind: "judging";
};

/** What a person reads for a message between its storing (the Source's 202) and its Decision, by its state. */
export const JUDGING_TEXT = {
    evaluating:
        "haumea judges this message now. The Decision takes the place of this line.",
    queued: "This message is stored and waits to be judged: its Thread has an Eval that runs, or one is about to start.",
} as const;

/**
 * A message that is stored and has no Decision yet, as an entry: the Thread record holds it as `evaluating` (the
 * batch of the Eval that runs) or as `queued`. The Decision's entry takes its place when the Eval ends.
 */
export const judgingEntry = (
    trigger: Trigger,
    state: keyof typeof JUDGING_TEXT
): JudgingEntry => ({
    id: `${trigger.id}:judging`,
    at: time(trigger.at),
    kind: "judging",
    state,
    title: cut(trigger.text),
    text: JUDGING_TEXT[state],
    actor: trigger.actor.name ?? trigger.actor.id,
    source: trigger.source,
    triggerId: trigger.id,
});

/** A Decision as the admin API answers it: the record, and its reason as a person reads it (`said`). */
export const decisionView = (
    decision: Decision,
    trigger: Trigger | undefined
): Decision & { readonly said: string } => ({
    ...decision,
    said: reasonText(decision.reason, trigger, decision.detail),
});

/**
 * What haumea did lately, newest first: the messages it has stored and not decided yet, its Decisions, the Reports
 * and the ends of the Tickets.
 */
export const recentActivity = (store: Store["Service"]) =>
    Effect.gen(function* () {
        // The feed shows the newest entries, so it reads the newest records only: the open Tickets, the
        // Tickets that ended last, and the newest Decisions of every Thread.
        const tickets = [
            ...(yield* store.recentEnded(ACTIVITY_SHOWN)),
            ...(yield* store.openTickets),
        ];

        // The messages between a Source's 202 and their Decision: the Thread records name them.
        const waiting = (yield* store.activeThreads).flatMap((thread) =>
            (["evaluating", "queued"] as const).flatMap((state) =>
                (thread[state] ?? []).map((id) => ({ id, state }))
            )
        );

        const waits = new Set(waiting.map((entry) => entry.id));

        // A message that is judged again now shows one time, as being judged: the "not judged" line of its
        // earlier try gives way, so a person never reads two states of one message.
        const decisions = (yield* store.recentDecisions(ACTIVITY_SHOWN))
            .filter(
                (decision) =>
                    !(
                        decision.kind === "unavailable" &&
                        waits.has(decision.triggerId)
                    )
            )
            .map((decision) => ({ decision, at: time(decision.at) }))
            .sort(newestFirst)
            .slice(0, ACTIVITY_SHOWN);

        // Only the Triggers of the Decisions that are shown are read.
        const judged = yield* Effect.forEach(decisions, ({ decision }) =>
            Effect.map(store.trigger(decision.triggerId), (trigger) =>
                decisionEntry(decision, trigger)
            )
        );

        const judging = yield* Effect.forEach(
            waiting.slice(-ACTIVITY_SHOWN),
            ({ id, state }) =>
                Effect.map(store.trigger(id), (trigger) =>
                    trigger === undefined ? [] : [judgingEntry(trigger, state)]
                )
        );

        return [...judging.flat(), ...judged, ...ticketEntries(tickets)]
            .sort(newestFirst)
            .slice(0, ACTIVITY_SHOWN);
    });

/** The routes, for a dashboard that listens on `port`. */
export const activityRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const store = yield* Store;
            const usage = yield* ModelUsage;
            const route = routesOn(port);

            const activity = recentActivity(store);

            return Layer.mergeAll(
                route("GET", "/api/activity", () => activity),
                route("GET", "/api/usage", () => usage.snapshot)
            );
        })
    );
