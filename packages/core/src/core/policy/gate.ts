// The gate: the deterministic first layer of an Eval. It decides whether a Trigger may originate work, and with what
// strength, before any model call.
import type { Trigger } from "../models/trigger.ts";
import { listedBot } from "./admission.ts";
import type { PolicyConfig } from "./config.ts";
import { matchingRules } from "./filters.ts";
import { gateHuman, gateMachine, GateResult } from "./gate-senders.ts";

export { GateResult } from "./gate-senders.ts";

/** Decide whether a Trigger may originate work, and with what strength. */
export const gate = (
    policy: PolicyConfig,
    trigger: Trigger,
    threadHasTickets: boolean
): GateResult =>
    filtered(
        policy,
        trigger,
        trigger.actor.human
            ? gateHuman(policy, trigger, threadHasTickets)
            : gateMachine(policy, trigger)
    );

/**
 * The rule filters (`when`): an inferred Trigger that no enabled rule can match is refused with no model call, and
 * one some rules can match carries them. An explicit request never goes through the filters. A follow-up on a
 * Thread with Tickets is for them, not for a rule, so it passes too.
 */
const filtered = (
    policy: PolicyConfig,
    trigger: Trigger,
    result: GateResult
): GateResult => {
    if (!GateResult.$is("Admitted")(result)) return result;

    if (result.strength !== "inferred" || result.basis.via === "followup")
        return result;

    const rules = matchingRules(policy, trigger);

    if (rules === undefined) return result;

    if (rules.length === 0)
        return GateResult.Refused({ reason: "no_rule_matches" });

    return GateResult.Admitted({ ...result, rules });
};

/** How a Trigger on a Thread with an open Ticket reaches that Ticket's agent. */
export type Reach =
    /** A request to the Ticket: its agent decides it, and the Ticket owns it. */
    | "request"
    /** Information: the agent reads it marked as context, and an Eval decides the Trigger. */
    | "context"
    /** Nothing: the agent does not see it, and an Eval decides the Trigger. */
    | "none";

/**
 * Whether the sender of a Trigger may reach the agent of an open Ticket on its Thread, by the gate's own rules for
 * a follow-up: a person the gate makes explicit steers the Ticket; another person in a shared conversation informs
 * it, in an accept mode other than `off`; a bot must be on the bot list. An event without a sender is the Source's
 * own, such as a monitor's transition or a build's result, and reaches the Ticket as before.
 */
export const reachOf = (policy: PolicyConfig, trigger: Trigger): Reach => {
    if (!trigger.actor.human)
        return trigger.actor.id === "" ||
            listedBot(policy, trigger.actor) !== undefined
            ? "request"
            : "none";

    const result = gateHuman(policy, trigger, true);

    if (!GateResult.$is("Admitted")(result)) return "none";

    if (result.strength === "explicit") return "request";

    // A message the gate admits for itself, such as one in an observed channel, is its own candidate.
    return result.basis.via === "followup" ? "context" : "none";
};
