// One Ticket for its page in the operator's dashboard: its row, its Reports, what it waits for, the history of
// its agent, each tool call with what came of it, and why the work was allowed. It only reads.
import { Clock, Effect, Option } from "effect";
import { Journal } from "../../agent/journal.ts";
import { ApprovalLog, Approvals } from "../../core/approvals.ts";
import { policyVersion } from "../../core/policy/config.ts";
import { isOpen } from "../../core/models/ticket.ts";
import { PolicySource, Store } from "../../core/ports.ts";
import { Activities } from "../../executor/activity.ts";
import { CONSOLE } from "../../sources/console.ts";
import { Sources } from "../../sources/registry.ts";
import { decisionView } from "../activity.ts";
import { workFacts } from "../person/known.ts";
import { needOf } from "../person/needs.ts";
import { waitReason } from "../person/reason.ts";
import { resultData } from "../result-data.ts";
import { notFound } from "../route.ts";
import { citedSources } from "../sources.ts";
import { messageView, ticketRow } from "../views.ts";
import { authorizationOf } from "./authorization.ts";
import { callRecords } from "./calls.ts";
import { storyOf, traceOf } from "./trace.ts";

/** How many messages of a history, and Triggers of a Ticket, one answer holds. */
export const HISTORY_SHOWN = 200;

/** Make the read of one Ticket, on the records it shows. */
export const ticketDetails = Effect.gen(function* () {
    const store = yield* Store;
    const journal = yield* Journal;
    const approvals = yield* Approvals;
    const log = yield* ApprovalLog;
    const policies = yield* PolicySource;
    const activities = yield* Activities;
    const facts = yield* workFacts;

    // The console Source of the config, if it has one: the dashboard answers an Approval in its conversations.
    const console = Option.getOrUndefined(
        yield* Effect.serviceOption(Sources)
    )?.instances.find(
        (instance) => instance.kind === CONSOLE && instance.enabled
    )?.id;

    /** The Ticket `id`. A Ticket nobody has is not found: it may be older than what haumea keeps. */
    return (id: string) =>
        Effect.gen(function* () {
            const ticket = yield* store.ticket(id);

            if (ticket === undefined)
                return yield* notFound(`No Ticket ${id.slice(0, 120)}.`);

            const inputs = (ticket.inputs ?? []).slice(-HISTORY_SHOWN);

            const triggers = yield* Effect.forEach(
                inputs.filter((input) => input.kind === "trigger"),
                (input) => store.trigger(input.id)
            );

            const shown = (yield* journal.transcript(id)).slice(-HISTORY_SHOWN);
            const pending = yield* approvals.pending;
            const request = pending.find((entry) => entry.ticketId === id);
            const policy = yield* policies.current;

            const decisions = yield* Effect.forEach(
                (yield* Effect.forEach(ticket.threads, (key) =>
                    store.decisions(key)
                )).flat(),
                (decision) =>
                    Effect.map(store.trigger(decision.triggerId), (trigger) =>
                        decisionView(decision, trigger)
                    )
            );

            const known = yield* facts.knownOf(ticket);
            const now = yield* Clock.currentTimeMillis;
            const reason = waitReason(ticket, pending, now, known);

            const approval =
                request === undefined
                    ? undefined
                    : yield* facts.approvalOf(request, ticket, console, known);

            const calls = yield* callRecords(
                { store, journal, log },
                ticket,
                shown,
                policy
            );

            const opened = decisions.find(
                (decision) =>
                    decision.ticketId === ticket.id &&
                    decision.kind === "accept"
            );

            const found = triggers.flatMap((trigger) =>
                trigger === undefined ? [] : [trigger]
            );

            return {
                row: ticketRow(
                    ticket,
                    pending,
                    yield* activities.get(ticket.id),
                    { reason }
                ),
                ticket,
                // The Approval the Ticket waits for now, with what a person needs to judge it.
                approval,
                // What the work needs from a person now, with why as a typed fact.
                need: isOpen(ticket)
                    ? needOf(ticket, pending, console, { reason, approval })
                    : undefined,
                // The work in one line, and its trace as a tree on one time axis.
                story: storyOf(
                    ticket,
                    calls,
                    {
                        word: "accepted",
                        detail:
                            ticket.mandate.strength === "explicit"
                                ? "a person's request"
                                : ticket.mandate.rules.length > 0
                                  ? `rule ${ticket.mandate.rules.join(", ")}`
                                  : "automatic work",
                        at:
                            opened === undefined
                                ? undefined
                                : Date.parse(opened.at) || undefined,
                    },
                    reason
                ),
                trace: traceOf(ticket, found, shown, calls),
                // The conversation of Ask that the Ticket belongs to, when it came from there.
                conversation: ticket.channels.find(
                    (channel) => channel.source === console
                )?.address,
                triggers: found,
                decisions,
                // Why the work was allowed, and which Decisions are its own.
                authorization: authorizationOf(
                    ticket,
                    decisions,
                    policyVersion(policy)
                ),
                history: shown.map(messageView),
                // Each tool call of the shown history: what came of it, when, under which rule and Approval.
                calls,
                // What the tools answered as structured data, by the call id of a result in the history.
                resultData: yield* resultData(journal, ticket.id, shown),
                unfinishedCalls: yield* journal.unfinished(id),
                sources: yield* citedSources(journal, ticket),
            };
        });
});
