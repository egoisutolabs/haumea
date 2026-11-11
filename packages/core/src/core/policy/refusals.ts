// The refusals of an Eval: why an attach or a stop that an assessment asks for may not apply. Pure checks.
import type { Admitted } from "../batch.ts";
import { isOpen, stoppedByPerson, type Ticket } from "../models/ticket.ts";
import type { Trigger } from "../models/trigger.ts";
import type { PolicyConfig } from "./config.ts";
import { admitsInferred, revalidate } from "./mandate.ts";

/** What the Engine read about an attach target in its transaction. */
export interface AttachFacts {
    /** The target handed back a message of the batch before. */
    readonly handedBack: boolean;
    /** The Source still listens to the scope of the target's Mandate. Read only for an ended target. */
    readonly listening: boolean;
}

/**
 * Why the batch may not go to the target Ticket, if it may not. An ended target reopens: its Mandate must still
 * hold, and an inferred batch (nobody asked) reopens it only where an inferred accept of its rules would be made.
 */
export const attachRefusal = (
    target: Ticket | undefined,
    admitted: Admitted,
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
        admitted.strength === "inferred" &&
        !admitsInferred(policy, target.mandate.rules)
    )
        return "an event cannot reopen this Ticket under the current Policy";

    return undefined;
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
