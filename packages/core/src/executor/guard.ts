// The tool guard: every Executor tool call passes here before it runs. It checks that the Ticket's Mandate still
// holds under the current Policy, and applies the Policy's tool tiers (invariant 7).
import { Duration, Effect } from "effect";
import type { ToolArgs } from "../agent/tool.ts";
import { Approvals } from "../core/approvals.ts";
import type { Ticket } from "../core/models/ticket.ts";
import { type ToolTier } from "../core/policy/config.ts";
import {
    toolRule,
    toolTier,
    type ToolCallFacts,
} from "../core/policy/tools.ts";
import { revalidate } from "../core/policy/mandate.ts";
import { Channels, Outbox, PolicySource } from "../core/ports.ts";
import { argumentFacts } from "./tool-arguments.ts";

export { argumentFacts } from "./tool-arguments.ts";

/**
 * The services the guard reads: the Policy, the Sources (whether one still listens to a Mandate's scope), the
 * Approvals, and the Outbox for the approval cards.
 */
export type GuardServices = PolicySource | Channels | Approvals | Outbox;

/** What the agent reads when its Ticket's Mandate holds no more. */
export const MANDATE_GONE =
    "The Policy no longer lets this Ticket act: the person or the rule it works for is not allowed any more. No tool call runs. Report blocked and say so.";

/**
 * Whether the Ticket's Mandate holds under the current Policy and the Source's current scope. The acceptance of a
 * Ticket is not a permission for ever: a person taken off the allowed list, a rule turned off or a mode other than
 * `auto` ends what the Ticket's agent may do, for a read as for a write.
 */
export const mandateHolds = (ticket: Ticket) =>
    Effect.gen(function* () {
        const policy = yield* (yield* PolicySource).current;
        const { basis } = ticket.mandate;

        const listening = yield* (yield* Channels).listening(
            basis.source,
            basis.row
        );

        return revalidate(policy, ticket.mandate, listening);
    });

/** How long a `confirm` tool call waits for a person before it fails. */
export const APPROVAL_TIMEOUT = Duration.minutes(30);

/** The guard's verdict on one tool call, with the tier the Policy gave it. */
export interface Verdict {
    readonly allowed: boolean;
    readonly reason: string;
    readonly tier: ToolTier;
    /** The Approval that allowed a `confirm` call. */
    readonly approvalId?: string;
}

/**
 * The tier of a call under the current Policy, without asking anybody. `deny` when the Ticket's Mandate holds no
 * more, so every path that runs a call (the agent's, a replay after a restart, a watch's poll) stops there.
 */
export const tierOf = (ticket: Ticket, tool: string, args: ToolArgs) =>
    Effect.gen(function* () {
        if (!(yield* mandateHolds(ticket))) return "deny" as const;

        const policy = yield* (yield* PolicySource).current;
        const facts: ToolCallFacts = { tool, args: argumentFacts(args) };

        return toolTier(policy, facts, ticket.mandate);
    });

/** Whether a tool rule of the current Policy matches the call. A call that no rule matches never runs. */
const ruled = (tool: string, args: ToolArgs) =>
    Effect.map(
        Effect.flatMap(PolicySource, (source) => source.current),
        (policy) =>
            toolRule(policy, { tool, args: argumentFacts(args) }) !== undefined
    );

/**
 * Decide whether a tool call may run for a Ticket.
 * A `confirm` call posts an approval card to the Ticket's conversations and waits for an allowed person; `waiting`
 * wraps that wait, so the caller can give up what it holds meanwhile, such as a worker slot.
 */
export const authorize = (
    ticket: Ticket,
    callId: string,
    tool: string,
    args: ToolArgs,
    waiting: <A, E, R>(
        wait: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E, R> = (wait) => wait
) =>
    Effect.gen(function* () {
        const tier = yield* tierOf(ticket, tool, args);

        if (tier === "read" || tier === "auto")
            return { allowed: true, reason: tier, tier };

        if (tier === "deny") {
            if (!(yield* mandateHolds(ticket)))
                return { allowed: false, reason: MANDATE_GONE, tier };

            return {
                allowed: false,
                reason: (yield* ruled(tool, args))
                    ? `The Policy denies ${tool}.`
                    : `No tool rule of the Policy names ${tool} with these arguments, so the call does not run. Only a person can add a rule: report blocked and say which tool you need.`,
                tier,
            };
        }

        const approvals = yield* Approvals;
        const outbox = yield* Outbox;
        const approvalId = `${ticket.id}:${callId}`;

        const summary = Array.from(
            argumentFacts(args),
            ([name, value]) => `${name}=${value}`
        ).join(", ");

        const text = `Approval needed for **${ticket.title}**: \`${tool}\` with ${summary || "no arguments"}.`;

        const publish = Effect.forEach(
            ticket.channels,
            (channel, index) =>
                outbox.send({
                    id: `${approvalId}:${index}`,
                    channel,
                    text,
                    purpose: "approval",
                    ticketId: ticket.id,
                    approvalId,
                }),
            { discard: true }
        );

        // The request is registered before any card shows its id, so an early answer is not lost.
        const outcome = yield* waiting(
            approvals.request(
                {
                    id: approvalId,
                    ticketId: ticket.id,
                    tool,
                    summary,
                    channels: ticket.channels,
                },
                APPROVAL_TIMEOUT,
                publish
            )
        );

        if (outcome === "approve") {
            // The Policy can change while the call waits: the call runs only if it still allows the call.
            const now = yield* tierOf(ticket, tool, args);

            if (now === "deny") {
                return {
                    allowed: false,
                    reason: `The Policy changed while the call waited, and denies ${tool} now.`,
                    tier: now,
                };
            }

            return { allowed: true, reason: "approved", tier, approvalId };
        }

        const reason =
            outcome === "deny"
                ? "A person denied the call."
                : "Nobody approved the call in time.";

        return { allowed: false, reason, tier };
    });
