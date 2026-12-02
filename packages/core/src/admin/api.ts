// The routes of the operator's dashboard: what haumea does now, the history of one piece of work, and a person's
// actions (`EngineForPeople`). Every route passes the guard first. The reads change nothing.
import { Clock, Effect, Layer, Option } from "effect";
import { Approvals } from "../core/approvals.ts";
import type { ApprovalRequest } from "../core/approvals.ts";
import { EffectQueue, PARKED } from "../core/effects.ts";
import { Engine, type EngineForPeople } from "../core/engine.ts";
import { type Health, HealthBoard } from "../core/health.ts";
import type { Ticket } from "../core/models/ticket.ts";
import { Receipts, REPLY } from "../core/outbox.ts";
import { policyVersion } from "../core/policy/config.ts";
import { PolicySource, Store } from "../core/ports.ts";
import { CONSOLE } from "../sources/console.ts";
import { modelBoardName } from "../llm/health.ts";
import { Sources } from "../sources/registry.ts";
import { Toolbox } from "../tools/mcp.ts";
import { decisionView } from "./activity.ts";
import {
    healthWithJudging,
    inboxCounts,
    inboxOrder,
    judgingOf,
    notJudgedItems,
    setupSteps,
    waitingIds,
    workItems,
} from "./attention.ts";
import { decisionsNeeded, OUTCOMES_SHOWN, recentOutcomes } from "./inbox.ts";
import { workFacts } from "./person/known.ts";
import { type Need, needOf } from "./person/needs.ts";
import { lessonUndoRoutes } from "./lesson-undo.ts";
import { personRoutes } from "./person.ts";
import { policyReviewRoutes } from "./policy-review.ts";
import { recoveryRoutes } from "./recovery.ts";
import { outcome, routesOn } from "./route.ts";
import { ticketRoutes, ticketRows } from "./tickets.ts";
import { effectSummary, type TicketRow } from "./views.ts";

/** The board name of the model that judges new messages. */
const ASSESSOR = modelBoardName("assessor");

// The reads: what haumea does now, and the history of one Ticket or Thread. They change nothing.

/** How many Triggers of a Thread one answer holds. */
const HISTORY_SHOWN = 200;

/** How many ended Tickets the recent outcomes read. */
const ENDED_SHOWN = 100;

/** A part of the health board that does not work, as an entry of the Overview's `needsPerson`. */
export interface PartInTrouble {
    readonly kind: "part";
    /** The name the part reports under, such as `model: assessor`. */
    readonly name: string;
    readonly state: "degraded" | "error";
    /** The cause, with what to do when the part knows it. */
    readonly detail: string;
    readonly since: number;
}

/** The parts of the board that are not `ok`, in the board's order. */
export const partsInTrouble = (
    board: Readonly<Record<string, Health>>
): ReadonlyArray<PartInTrouble> =>
    Object.entries(board).flatMap(([name, entry]) =>
        entry.state === "ok"
            ? []
            : [
                  {
                      kind: "part" as const,
                      name,
                      state: entry.state,
                      detail: entry.detail,
                      since: entry.since,
                  },
              ]
    );

/** Make the reads, on the services they show. */
export const adminReads = Effect.gen(function* () {
    const store = yield* Store;
    const approvals = yield* Approvals;
    const effects = yield* EffectQueue;
    const receipts = yield* Receipts;
    const board = yield* HealthBoard;
    const policies = yield* PolicySource;

    // The console Source of the config, if it has one: the dashboard answers an Approval in its conversations.
    const console = Option.getOrUndefined(
        yield* Effect.serviceOption(Sources)
    )?.instances.find(
        (instance) => instance.kind === CONSOLE && instance.enabled
    )?.id;

    const rowsOf = yield* ticketRows;
    const facts = yield* workFacts;

    const sources = Option.getOrUndefined(
        yield* Effect.serviceOption(Sources)
    )?.instances.filter((instance) => instance.enabled);

    const toolbox = Option.getOrUndefined(yield* Effect.serviceOption(Toolbox));

    /** What each of `tickets` needs from a person, by Ticket id, from the reason its row already holds. */
    const needsOf = (
        tickets: ReadonlyArray<Ticket>,
        rows: ReadonlyArray<TicketRow>,
        pending: ReadonlyArray<ApprovalRequest>
    ) =>
        Effect.gen(function* () {
            const found = new Map<string, Need>();

            for (const ticket of tickets) {
                const reason = rows.find((row) => row.id === ticket.id)?.reason;

                const request = pending.find(
                    (entry) => entry.ticketId === ticket.id
                );

                const need = needOf(ticket, pending, console, {
                    reason,
                    approval:
                        request === undefined
                            ? undefined
                            : yield* facts.approvalOf(
                                  request,
                                  ticket,
                                  console,
                                  yield* facts.knownOf(ticket)
                              ),
                });

                if (need !== undefined) found.set(ticket.id, need);
            }

            return found;
        });

    // The Decisions of some Threads, each with its reason as a person reads it.
    const decisionsOf = (keys: ReadonlyArray<string>) =>
        Effect.gen(function* () {
            const all = (yield* Effect.forEach(keys, (key) =>
                store.decisions(key)
            )).flat();

            return yield* Effect.forEach(all, (decision) =>
                Effect.map(store.trigger(decision.triggerId), (trigger) =>
                    decisionView(decision, trigger)
                )
            );
        });

    const overview = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const openTickets = yield* store.openTickets;
        const open = yield* rowsOf(Effect.succeed(openTickets));
        const policy = yield* policies.current;
        const pending = yield* approvals.pending;
        const listed = yield* effects.listed;
        const stuck = yield* receipts.stuck;

        // The judging of new messages, from the records: what waits, and how the newest judgement ended.
        const threads = yield* store.activeThreads;
        const waiting = waitingIds(threads);
        const recent = yield* store.recentDecisions(OUTCOMES_SHOWN);

        const triggers = new Map(
            (yield* Effect.forEach(
                [...waiting, ...recent.map((decision) => decision.triggerId)],
                (id) => store.trigger(id)
            )).flatMap((trigger) =>
                trigger === undefined ? [] : [[trigger.id, trigger] as const]
            )
        );

        const reported = yield* board.all;

        const judging = judgingOf(
            [...waiting].flatMap((id) => triggers.get(id) ?? []),
            recent,
            reported[ASSESSOR],
            now
        );

        const health = healthWithJudging(reported, judging, now);

        // An ended Ticket keeps its unchecked calls: a stop that cut a write is such a case.
        const uncertain = [
            ...open,
            ...(yield* rowsOf(store.endedUnchecked)),
        ].filter((row) => row.uncertain > 0);

        return {
            now,
            policy: {
                mode: policy.mode,
                version: policyVersion(policy),
            },
            health,
            // Does anything need a person now? A part that does not work is in the list from the first moment
            // the board knows it, before any Ticket exists: then each Ticket that waits for a person.
            // The board as the parts reported it: the judging is said one time here, by its own part or by
            // its model, never by both.
            needsPerson: [
                ...partsInTrouble(
                    reported[ASSESSOR]?.state === "ok" ||
                        reported[ASSESSOR] === undefined
                        ? health
                        : reported
                ),
                ...open
                    .filter((row) => row.waiting.on === "person")
                    .map((row) => ({ kind: "ticket" as const, ...row })),
            ],
            approvals: pending,
            uncertain,
            // The same work, each Ticket one time with its Approval: what the page counts and lists.
            decisions: decisionsNeeded(
                [...open, ...uncertain],
                pending,
                console
            ),
            // The same, ranked and typed: what failed, what waits too long, then the decisions by age, with
            // the messages that were not judged. The page's counts are these counts.
            inbox: yield* Effect.gen(function* () {
                const items = [
                    ...workItems(
                        [...open, ...uncertain],
                        yield* needsOf(openTickets, open, pending)
                    ),
                    ...notJudgedItems(
                        recent.filter(
                            (decision) => decision.ticketId === undefined
                        ),
                        (id) => triggers.get(id),
                        waiting,
                        now
                    ),
                ].sort(inboxOrder);

                return { items, counts: inboxCounts(items) };
            }),
            judging,
            // Each thing to recover one time: a message that did not go out and the queued work that sends
            // it are one thing.
            toRecover:
                listed.filter((row) => row.due === PARKED || row.attempts > 0)
                    .length +
                stuck.filter(
                    (entry) =>
                        !listed.some(
                            (row) =>
                                row.kind === REPLY &&
                                row.key === entry.message.id
                        )
                ).length,
            // The three steps of a first setup. The page leads with them until each is done.
            setup: setupSteps({
                health: reported,
                sources: (sources ?? []).map((instance) => ({
                    id: instance.id,
                    kind: instance.kind,
                })),
                received:
                    recent.length > 0 ||
                    open.length > 0 ||
                    (yield* store.endedCount) > 0,
                policy,
                tools: (toolbox?.tools ?? []).map((tool) => tool.name),
            }),
            stuckMessages: stuck,
            effects: effectSummary(listed, now),
            counts: {
                open: open.length,
                person: open.filter((row) => row.waiting.on === "person")
                    .length,
                worker: open.filter((row) => row.waiting.on === "worker")
                    .length,
                event: open.filter((row) => row.waiting.on === "event").length,
                ended: yield* store.endedCount,
            },
        };
    });

    const thread = (key: string) =>
        Effect.gen(function* () {
            const found = yield* store.thread(key);

            if (found === undefined) return { error: `No Thread ${key}.` };

            const triggers = yield* Effect.forEach(
                found.triggerIds.slice(-HISTORY_SHOWN),
                (id) => store.trigger(id)
            );

            return {
                thread: found,
                triggers: triggers.flatMap((trigger) =>
                    trigger === undefined ? [] : [trigger]
                ),
                decisions: yield* decisionsOf([key]),
            };
        });

    /** The recent outcomes: the open Tickets and the Tickets that ended last, with the messages without work. */
    const outcomes = Effect.gen(function* () {
        return yield* recentOutcomes(store, [
            ...(yield* rowsOf(store.openTickets)),
            ...(yield* rowsOf(store.recentEnded(ENDED_SHOWN))),
        ]);
    });

    return { rowsOf, overview, thread, outcomes };
});

// The routes.

/** The routes, for a dashboard that listens on `port`. */
export const adminRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const effects = yield* EffectQueue;
            const receipts = yield* Receipts;
            const engine: EngineForPeople = yield* Engine;
            const reads = yield* adminReads;

            const route = routesOn(port);

            const id = (query: URLSearchParams) => query.get("id") ?? "";

            return Layer.mergeAll(
                policyReviewRoutes(port),
                recoveryRoutes(port),
                lessonUndoRoutes(port),
                personRoutes(port),
                ticketRoutes(port),
                route("GET", "/api/overview", () => reads.overview),
                route("GET", "/api/outcomes", () => reads.outcomes),
                route("GET", "/api/thread", (query) =>
                    reads.thread(query.get("key") ?? "")
                ),
                route("GET", "/api/effects", () => effects.listed),
                route("GET", "/api/messages", () => receipts.stuck),
                route("POST", "/api/trigger/reevaluate", (query) =>
                    Effect.map(engine.reevaluate(id(query)), (done) =>
                        outcome(done, "No such Trigger.")
                    )
                ),
                route("POST", "/api/decision/dismiss", (query) =>
                    Effect.map(engine.dismiss(id(query)), (done) =>
                        outcome(
                            done,
                            "Only an unavailable Decision can be dismissed."
                        )
                    )
                ),
                route("POST", "/api/effects/unpark", () =>
                    Effect.as(effects.unpark(), { done: true })
                )
            );
        })
    );
