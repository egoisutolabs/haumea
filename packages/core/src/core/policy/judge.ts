// The judgement of an Eval: what the Policy lets an assessment become, and why an attach or a stop that an assessment
// asks for may not apply. Pure steps; the Engine reads the records in its transaction, asks these, and carries out the
// answer.
import type { Admitted } from "../batch.ts";
import { isOpen, stoppedByPerson, type Ticket } from "../models/ticket.ts";
import type { Trigger } from "../models/trigger.ts";
import type { Mandate } from "../models/mandate.ts";
import type { Assessed } from "../models/decision.ts";
import type { Assessment } from "../ports.ts";
import { type PolicyConfig, policyVersion } from "./config.ts";
import { admitsInferred, revalidate, rulesHold } from "./mandate.ts";

/** What the Engine read about an attach target in its transaction. */
export interface AttachFacts {
    /** The target handed back a message of the batch before. */
    readonly handedBack: boolean;
    /** The Source still listens to the scope of the target's Mandate. Read only for an ended target. */
    readonly listening: boolean;
}

/**
 * Why the batch may not go to the target Ticket, if it may not. An ended target reopens: its Mandate must still
 * hold, and an inferred batch (nobody asked) reopens it only where an inferred
 * accept of its rules would be made. `lead` is the Trigger that gives the attach its strength; what each Trigger
 * of the batch is to the target is `attachStanding`.
 */
export const attachRefusal = (
    target: Ticket | undefined,
    lead: Admitted,
    facts: AttachFacts,
    policy: PolicyConfig
): string | undefined => {
    if (target === undefined) return "no such Ticket";

    if (stoppedByPerson(target)) return "a person stopped the Ticket";

    if (facts.handedBack) return "the Ticket handed the message back";

    if (isOpen(target)) return undefined;

    if (!revalidate(policy, target.mandate, facts.listening))
        return "the Ticket's Mandate no longer holds";

    if (
        lead.strength === "inferred" &&
        !admitsInferred(policy, target.mandate.rules)
    )
        return "an event cannot reopen this Ticket under the current Policy";

    return undefined;
};

/**
 * What one Trigger of a batch is to the work that the batch's Eval opens or feeds. Each Trigger keeps its own
 * gate result to the end of the Eval: the primary gives the Eval its strength, and lends its sender's authority
 * to no other Trigger of the batch.
 */
export type Standing =
    /** A request to the Ticket: its agent decides it, and the Ticket owns it. */
    | { readonly _tag: "Request" }
    /** Information: the agent reads it marked as context, the Ticket does not own it. */
    | { readonly _tag: "Context" }
    /** Nothing to the Ticket: it is no Input, and gets its own `ignore` Decision with this reason. */
    | {
          readonly _tag: "Refused";
          readonly reason: string;
          readonly detail?: string;
      };

const REQUEST: Standing = { _tag: "Request" };
const CONTEXT: Standing = { _tag: "Context" };

/** Why a follow-up of a person the Policy does not obey is no request of a Ticket an Eval routes it to. */
export const NOT_ALLOWED_ATTACH =
    "its sender is not on the allowed list, and no admission row admits the message";

/**
 * What a Trigger of the batch is to the Ticket that an accept opens under `mandate`:
 * - a follow-up that the gate refuses on a Thread without Tickets (`refusedAlone`) is refused with that reason,
 *   as its own accept is (`judge`): the Tickets of a Thread admit it to them, and to nothing new;
 * - an explicit request is a request;
 * - what nobody asked for (an inferred Trigger) is context for work that a person asked for;
 * - beside an inferred Mandate, an inferred Trigger is a request where its own gate result lets it be accepted
 *   under the Mandate's rules (its `when` filters, and the one rule it names), and context otherwise.
 */
export const openStanding = (entry: Admitted, mandate: Mandate): Standing => {
    if (entry.refusedAlone !== undefined)
        return { _tag: "Refused", ...entry.refusedAlone };

    if (entry.strength === "explicit") return REQUEST;

    if (mandate.strength === "explicit") return CONTEXT;

    const only = entry.trigger.rule;
    const offered = entry.rules;

    const under =
        mandate.rules.every((id) => only === undefined || id === only) &&
        mandate.rules.every((id) => offered?.includes(id) ?? true);

    return under ? REQUEST : CONTEXT;
};

/**
 * What a Trigger of the batch is to the Ticket an attach routes the batch to:
 * - a message of a person the Policy does not obey, and whom no admission row admits, adds no request to work
 *   and reopens none, whatever the assessment says and whoever wrote beside it. The agent of an open Ticket on
 *   the Thread read it as context when it came (`reachOf`);
 * - what nobody asked for does not steer work that a person asked for: an inferred Trigger is context for a
 *   Ticket with an explicit Mandate that is open, or that a person's request of the batch reopens;
 * - anything else is a request.
 */
export const attachStanding = (
    entry: Admitted,
    lead: Admitted,
    target: Ticket
): Standing => {
    if (entry.refusedAlone?.reason === "not_allowed")
        return { _tag: "Refused", reason: NOT_ALLOWED_ATTACH };

    const informs =
        entry.strength === "inferred" &&
        target.mandate.strength === "explicit" &&
        (isOpen(target) || lead.strength === "explicit");

    return informs ? CONTEXT : REQUEST;
};

/** The Triggers of a batch by their standing, each list in the order of the batch. */
export interface Standings {
    /** The Triggers that become Inputs of the Ticket: `context` marks the ones it does not own. */
    readonly taken: ReadonlyArray<{
        readonly entry: Admitted;
        readonly context: boolean;
    }>;
    /** The Triggers that are nothing to the Ticket, each with the reason of its own `ignore` Decision. */
    readonly refused: ReadonlyArray<{
        readonly entry: Admitted;
        readonly reason: string;
        readonly detail?: string;
    }>;
}

/** Sort a batch by the standing of each of its Triggers. */
export const standingsOf = (
    batch: ReadonlyArray<Admitted>,
    standing: (entry: Admitted) => Standing
): Standings => {
    const all = batch.map((entry) => ({ entry, own: standing(entry) }));

    return {
        taken: all.flatMap(({ entry, own }) =>
            own._tag === "Refused"
                ? []
                : [{ entry, context: own._tag === "Context" }]
        ),
        refused: all.flatMap(({ entry, own }) => {
            if (own._tag !== "Refused") return [];

            const { _tag: _refused, ...why } = own;

            return [{ entry, ...why }];
        }),
    };
};

/**
 * Whether a stop may not apply: only an explicit request of a person stops a Ticket, and only an open one (dsh's
 * `stopNotExplicit`). The gate gives the strength; the assessor's word does not make a message explicit, so a
 * person the Policy does not obey cannot end another person's work. The reason is the Decision's.
 */
export const stopRefusal = (
    trigger: Trigger,
    strength: Admitted["strength"],
    target: Ticket | undefined
): "stop_refused" | "stop_not_explicit" | undefined => {
    if (!trigger.actor.human || target === undefined || !isOpen(target))
        return "stop_refused";

    return strength === "explicit" ? undefined : "stop_not_explicit";
};

const OUTCOMES = {
    Accept: "accept",
    Attach: "attach",
    Stop: "stop",
    Ignore: "ignore",
    Chat: "chat",
} as const satisfies Record<Assessment["_tag"], Assessed["outcome"]>;

/**
 * The model's assessment as a Decision keeps it (`Decision.assessed`) when the Policy decides otherwise: the
 * Decision's reason is then the Policy's own, and never the model's reason for another outcome.
 */
export const assessedOf = (assessment: Assessment): Assessed => ({
    outcome: OUTCOMES[assessment._tag],
    reason: assessment.reason,
});

/**
 * Why the Policy does not let an inferred accept open a Ticket. No valid rule comes first, since no accept mode
 * makes up for it: the code `no_enabled_rule` of `reasons.ts` when the Policy has no enabled rule at all, and a
 * sentence about the assessor's answer when it has some and the accept is under none of them. Then the mode's code.
 */
const inferredRefusal = (
    policy: PolicyConfig,
    rules: ReadonlyArray<string>
): string => {
    if (rulesHold(policy, rules))
        return policy.mode === "off" ? "mode_off" : "mode_observe";

    const enabled = policy.rules.filter((rule) => rule.enabled);

    if (enabled.length === 0) return "no_enabled_rule";

    const off = rules.filter((id) => !enabled.some((rule) => rule.id === id));

    return off.length === 0
        ? `The assessor accepted this event and named none of the enabled rules (${enabled.map((rule) => rule.id).join(", ")}), so no rule permits the work. A Ticket that no person asked for opens only under a rule the assessor names.`
        : `The assessor accepted this event under the rule${off.length > 1 ? "s" : ""} ${off.join(", ")}, which ${off.length > 1 ? "are" : "is"} not enabled in the Policy. haumea policy rule list shows the rules.`;
};

/**
 * The rules an inferred accept is under. An accept that names no rule, for an event the gate let exactly one rule
 * match, is under that rule: the assessor was offered no other, and its accept says the event is that rule's work.
 * With more rules offered, the assessor must name its rules.
 */
const acceptedUnder = (
    named: ReadonlyArray<string>,
    offered: ReadonlyArray<string> | undefined
): ReadonlyArray<string> =>
    named.length === 0 && offered?.length === 1 ? offered : named;

/** What the Engine does with an assessment, after the Policy judged it. */
export type Judgement =
    /** Open a Ticket under this Mandate. */
    | {
          readonly _tag: "Open";
          readonly mandate: Mandate;
          readonly title: string;
          readonly acknowledgement: string;
          readonly reason: string;
      }
    /** Route the batch to an existing Ticket; `attachRefusal` checks the target. */
    | {
          readonly _tag: "Attach";
          readonly ticketId: string;
          readonly reason: string;
          readonly assessed: Assessed;
      }
    /** Stop a Ticket of the Thread; `stopRefusal` checks the request and the target. */
    | {
          readonly _tag: "Stop";
          readonly ticketId: string;
          readonly reason: string;
          readonly assessed: Assessed;
      }
    /**
     * No work and no answer. `wouldAccept`: auto mode would have accepted it (observe mode only). `assessed`: the
     * model asked for another outcome, and `reason` is the Policy's.
     */
    | {
          readonly _tag: "Ignore";
          readonly reason: string;
          /** What the gate recorded beside a code, such as each rule's condition that failed. */
          readonly detail?: string;
          readonly wouldAccept: boolean;
          readonly assessed?: Assessed;
      }
    /** No work, and a short answer to the person who addressed the agent. */
    | {
          readonly _tag: "Reply";
          readonly reason: string;
          readonly text: string;
      };

/**
 * Judge an assessment of the batch's primary Trigger. The judgement says what the Eval does; what each Trigger
 * of the batch is to that work is its own standing (`openStanding`, `attachStanding`). The rules of a judgement:
 * - an inferred accept needs auto mode and enabled matched rules; in observe mode it counts as `wouldAccept`;
 * - an inferred accept that names no rule is under the one rule the gate let the event match, when it is one;
 * - a follow-up that the gate refuses on a Thread without Tickets opens no work: its accept is that refusal;
 * - an accept the Policy turns into an ignore carries the Policy's reason, and the model's assessment apart from it;
 * - only an explicit request gets an acknowledgement, a reply, and its evidence on the Mandate;
 * - an explicit Mandate carries no rules; an inferred one carries the matched rules;
 * - a Trigger that names its one rule (`Trigger.rule`) is accepted only under that rule, and only it.
 */
export const judge = (
    assessment: Assessment,
    admitted: Admitted,
    policy: PolicyConfig
): Judgement => {
    const { trigger, strength, basis } = admitted;
    const explicit = strength === "explicit";

    switch (assessment._tag) {
        case "Accept": {
            // A Trigger that names its one rule, such as a schedule's run, is accepted only under that rule.
            const only = trigger.rule;

            if (only !== undefined && !assessment.rules.includes(only))
                return {
                    _tag: "Ignore",
                    reason: `a run of this schedule is accepted only under its rule ${only}`,
                    wouldAccept: false,
                    assessed: assessedOf(assessment),
                };

            // The Tickets of a Thread admit a follow-up to them, and to nothing new: where the gate refuses the
            // event alone, an accept is that refusal, whatever rules the assessment names.
            if (!explicit && admitted.refusedAlone !== undefined)
                return {
                    _tag: "Ignore",
                    ...admitted.refusedAlone,
                    wouldAccept: false,
                    assessed: assessedOf(assessment),
                };

            // The rule filters let the event match these rules only (`when`): an accept under another is refused.
            const allowed = admitted.rules;

            const rules =
                only === undefined
                    ? acceptedUnder(assessment.rules, allowed)
                    : [only];

            if (
                allowed !== undefined &&
                !rules.every((id) => allowed.includes(id))
            )
                return {
                    _tag: "Ignore",
                    reason: `the event does not match the rule${rules.length > 1 ? "s" : ""} ${rules.join(", ")} (when)`,
                    wouldAccept: false,
                    assessed: assessedOf(assessment),
                };

            // The Policy's own reason: the model's reason argues for an accept, which this is not.
            if (!explicit && !admitsInferred(policy, rules)) {
                return {
                    _tag: "Ignore",
                    reason: inferredRefusal(policy, rules),
                    wouldAccept:
                        policy.mode === "observe" && rulesHold(policy, rules),
                    assessed: assessedOf(assessment),
                };
            }

            const mandate: Mandate = {
                policyVersion: policyVersion(policy),
                strength,
                actor: trigger.actor,
                basis,
                rules: explicit ? [] : rules,
                scope: assessment.scope,
            };

            const evidence = assessment.evidence?.trim() ?? "";

            return {
                _tag: "Open",
                mandate:
                    explicit && evidence !== ""
                        ? { ...mandate, evidence }
                        : mandate,
                title: assessment.title,
                acknowledgement: explicit ? assessment.acknowledgement : "",
                reason: assessment.reason,
            };
        }

        case "Attach":
        case "Stop":
            return {
                _tag: assessment._tag,
                ticketId: assessment.ticketId,
                reason: assessment.reason,
                assessed: assessedOf(assessment),
            };
        case "Ignore":
            return {
                _tag: "Ignore",
                reason: assessment.reason,
                wouldAccept: false,
            };
        // A person who addressed the agent gets a short answer, not silence. Nobody else gets one.
        case "Chat": {
            const text = assessment.reply.trim();

            return explicit && text !== ""
                ? { _tag: "Reply", reason: assessment.reason, text }
                : {
                      _tag: "Ignore",
                      reason: assessment.reason,
                      wouldAccept: false,
                  };
        }
    }
};
