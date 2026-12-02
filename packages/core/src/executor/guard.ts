// The tool guard: every Executor tool call passes here before it runs. It checks that the Ticket's Mandate still holds
// under the current Policy and the Source's scope, applies the Policy's tool tiers to the call's arguments, and asks a
// person when the tier is confirm (invariant 7).
import { Schema, Effect, Duration, type Context } from "effect";
import { refusalText, type Refusal } from "../agent/refusal.ts";
import { ToolArgs } from "../agent/tool.ts";
import type { Ticket } from "../core/models/ticket.ts";
import { revalidate } from "../core/policy/mandate.ts";
import { Channels, PolicySource, Outbox } from "../core/ports.ts";
import { Approvals } from "../core/approvals.ts";
import type { ToolTier } from "../core/policy/config.ts";
import {
    toolRule,
    toolTier,
    type ToolCallFacts,
} from "../core/policy/tools.ts";

/** How deep a nested argument is read for its dotted names. Deeper values are matched as their JSON text. */
const ARGUMENT_DEPTH = 4;

const argumentText = (value: ToolArgs[string]): string =>
    Schema.is(Schema.String)(value) ? value : JSON.stringify(value);

/** The entries of one argument: its own text, and each field of an object under a dotted name such as `job.name`. */
const argumentEntries = (
    name: string,
    value: ToolArgs[string],
    depth: number
): ReadonlyArray<readonly [string, string]> => {
    const own = [name, argumentText(value)] as const;

    if (depth >= ARGUMENT_DEPTH || !Schema.is(ToolArgs)(value)) return [own];

    return [
        own,
        ...Object.entries(value).flatMap(([field, inner]) =>
            argumentEntries(`${name}.${field}`, inner, depth + 1)
        ),
    ];
};

/**
 * Turn tool arguments into the text values that tool-rule globs match. A value that is not text is its JSON; a
 * field inside an object also has a dotted name, so a rule can name `options.env`.
 */
export const argumentFacts = (args: ToolArgs): ReadonlyMap<string, string> =>
    new Map(
        Object.entries(args).flatMap(([name, value]) =>
            argumentEntries(name, value, 0)
        )
    );

/** What the agent reads when its Ticket's Mandate holds no more. */
export const MANDATE_GONE =
    "The Policy no longer lets this Ticket act: the person or the rule it works for is not allowed any more. No tool call runs. Report blocked and say so.";

/** What a person reads then. */
export const MANDATE_GONE_SAID =
    "haumea stopped acting for this work: the Policy no longer allows the person or the rule it works for. `haumea policy` shows who and what is allowed, and so does the dashboard's Policy.";

/** Where a person changes what haumea may call: the command, and the place of the dashboard. */
const toolRulePlace = (tool: string) =>
    `haumea policy tool ${tool} <tier>, or the dashboard's Policy › Tool permissions.`;

/**
 * The refusals of the guard, each with the agent's words and a person's. A person reads theirs when the agent
 * asks for help, in a terminal and on the dashboard: it names the command that changes the Policy, which is of
 * no use to the agent.
 */
export const refusals = {
    mandateGone: (): Refusal => ({
        reason: MANDATE_GONE,
        said: MANDATE_GONE_SAID,
    }),
    noRule: (tool: string): Refusal => ({
        reason: `No tool rule of the Policy names ${tool} with these arguments, so the call does not run. Only a person can add a rule: report blocked, say which tool you need, and give the person the sentence below.`,
        said: `haumea may not call \`${tool}\`: no tool rule covers it. Add one: ${toolRulePlace(tool)}`,
    }),
    denied: (tool: string): Refusal => ({
        reason: `The Policy denies ${tool}. Only a person can change the rule: report blocked, and give the person the sentence below.`,
        said: `haumea may not call \`${tool}\`: a tool rule of the Policy denies it. To allow it: ${toolRulePlace(tool)}`,
    }),
    deniedWhileWaiting: (tool: string): Refusal => ({
        reason: `The Policy changed while the call waited, and denies ${tool} now.`,
        said: `haumea did not call \`${tool}\`: the Policy changed while the call waited for its Approval, and denies it now. To allow it: ${toolRulePlace(tool)}`,
    }),
    /**
     * A new call of a tool whose earlier call on the same Ticket has an unknown outcome that nobody settled. The
     * rule is by the tool, not by the tool and its arguments: a write that is tried again often differs in an
     * argument (a time, a text the model words anew) and is still the same write, so matching arguments would
     * let it through. The tool alone can only hold back too much, which costs a wait and never a second write.
     */
    heldByUnknown: (tool: string, callId: string): Refusal => ({
        reason: `Not run: an earlier call of ${tool} on this Ticket (call ${callId}) has an unknown outcome, and it may have taken effect. The host runs no new call of ${tool} for this Ticket until that call is settled: its tool's lookup answers, or a person checks. Do not try another way to do the same thing. Report blocked, and say that a person must check whether call ${callId} took effect; you are told what they found.`,
        said: `haumea did not call \`${tool}\` again: an earlier call of it for this work (call ${callId}) may already have taken effect, and nobody knows yet. Check in the other system whether it happened, then say so on the Ticket: the dashboard's Work page, the Ticket, the call. haumea then goes on.`,
    }),
    // A person's own answer, and its absence, need no second sentence.
    personDenied: (): Refusal => ({ reason: "A person denied the call." }),
    notApproved: (): Refusal => ({
        reason: "Nobody approved the call in time.",
    }),
} as const;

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

/**
 * The services the guard reads: the Policy, the Sources (whether one still listens to a Mandate's scope), the
 * Approvals, and the Outbox for the approval cards.
 */
export type GuardServices = PolicySource | Channels | Approvals | Outbox;

/** Run a wait in the caller's way, such as outside its worker slot. */
type Waiting = <A, E, R>(
    wait: Effect.Effect<A, E, R>
) => Effect.Effect<A, E, R>;

/** One tool call that asks to run for a Ticket. */
export interface CallRequest {
    readonly ticket: Ticket;
    readonly callId: string;
    readonly tool: string;
    readonly args: ToolArgs;
    /** Wraps the wait for a person, so the caller can give up what it holds meanwhile, such as a worker slot. */
    readonly whileWaiting?: Waiting;
    /**
     * Why a gate wants a person to confirm the call. With it, a call of the tier `read` or `auto` waits for an
     * Approval as a `confirm` call does. It never makes a call easier: `deny` stays `deny`.
     */
    readonly confirmBecause?: string | undefined;
}

/** The guard's permission for one tool call, or its refusal, with the tier the Policy gave the call. */
export interface GuardPermission {
    readonly allowed: boolean;
    /**
     * For an allowed call, why. For a refused one, the result the agent reads: the agent's words and, on a marked
     * last line, the sentence for a person (`agent/refusal.ts`).
     */
    readonly reason: string;
    /** The sentence for a person, when the refusal has one of its own. */
    readonly said?: string;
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

/**
 * Decide whether a tool call may run for a Ticket.
 * A `confirm` call posts an approval card to the Ticket's conversations and waits for an allowed person.
 */
export const authorize = (request: CallRequest) =>
    Effect.gen(function* () {
        const { ticket, tool, args, confirmBecause } = request;
        const tier = yield* tierOf(ticket, tool, args);

        if (
            (tier === "read" || tier === "auto") &&
            confirmBecause === undefined
        )
            return { allowed: true, reason: tier, tier };

        if (tier === "deny") return refused(yield* whyDenied(request), tier);

        const { outcome, approvalId } = yield* requestApproval(request);

        if (outcome !== "approve")
            return refused(
                outcome === "deny"
                    ? refusals.personDenied()
                    : refusals.notApproved(),
                tier
            );

        // The Policy can change while the call waits: the call runs only if it still allows the call.
        const now = yield* tierOf(ticket, tool, args);

        if (now === "deny")
            return refused(refusals.deniedWhileWaiting(tool), now);

        return { allowed: true, reason: "approved", tier, approvalId };
    });

/** A refusal as the guard's answer. */
const refused = (refusal: Refusal, tier: ToolTier): GuardPermission => {
    const answer = { allowed: false, reason: refusalText(refusal), tier };

    return refusal.said === undefined
        ? answer
        : { ...answer, said: refusal.said };
};

/** Why the Policy gives a call the tier `deny`. */
const whyDenied = ({ ticket, tool, args }: CallRequest) =>
    Effect.gen(function* () {
        if (!(yield* mandateHolds(ticket))) return refusals.mandateGone();

        const policy = yield* (yield* PolicySource).current;

        // A call that no tool rule matches never runs.
        return toolRule(policy, { tool, args: argumentFacts(args) }) ===
            undefined
            ? refusals.noRule(tool)
            : refusals.denied(tool);
    });

/** Publish the call's approval cards and wait for a person's answer, in the caller's way of waiting. */
export const requestApproval = (request: CallRequest) =>
    Effect.gen(function* () {
        const { ticket, callId, tool, args, confirmBecause } = request;
        const whileWaiting: Waiting = request.whileWaiting ?? ((wait) => wait);
        const approvals = yield* Approvals;
        const outbox = yield* Outbox;
        const approvalId = `${ticket.id}:${callId}`;

        const summary = Array.from(
            argumentFacts(args),
            ([name, value]) => `${name}=${value}`
        ).join(", ");

        const text = `Approval needed for **${ticket.title}**: \`${tool}\` with ${summary || "no arguments"}.${confirmBecause === undefined ? "" : ` Why it asks: ${confirmBecause}`}`;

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
                    // For a Source that draws its own card: the tool as a title, the arguments as a line.
                    approval: { tool, summary },
                }),
            { discard: true }
        );

        // The request is registered before any card shows its id, so an early answer is not lost.
        const outcome = yield* whileWaiting(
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

        return { outcome, approvalId };
    });

/**
 * The guard with its services bound. The executor builds one and hands it to each part that asks about a call, so
 * no part carries the services around.
 */
export interface Guard {
    readonly tierOf: (
        ticket: Ticket,
        tool: string,
        args: ToolArgs
    ) => Effect.Effect<ToolTier>;
    readonly authorize: (
        request: CallRequest
    ) => Effect.Effect<GuardPermission>;
}

/** Bind the guard to the services it reads. */
export const boundGuard = (
    services: Context.Context<GuardServices>
): Guard => ({
    tierOf: (ticket, tool, args) =>
        Effect.provide(tierOf(ticket, tool, args), services),
    authorize: (request) => Effect.provide(authorize(request), services),
});
