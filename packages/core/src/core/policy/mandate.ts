// Whether a Mandate holds under the current Policy, and whether an inferred assessment may become one.
import type { Mandate } from "../models/mandate.ts";
import {
    admissionOf,
    listedBot,
    listedPerson,
    STRENGTH_ORDER,
} from "./admission.ts";
import type { PolicyConfig } from "./config.ts";

/**
 * Check again that a Mandate holds under the current Policy, such as before an ended Ticket resumes.
 * `listening` tells whether the Source still listens to the Mandate's receiving scope.
 */
export const revalidate = (
    policy: PolicyConfig,
    mandate: Mandate,
    listening: boolean
): boolean =>
    // The rule of revalidation: whatever the branch, an inferred Mandate holds only
    // as an inferred acceptance would, in auto mode on a nonempty set of enabled rules.
    holdsByBasis(policy, mandate, listening) &&
    (mandate.strength === "explicit" || admitsInferred(policy, mandate.rules));

const holdsByBasis = (
    policy: PolicyConfig,
    mandate: Mandate,
    listening: boolean
): boolean => {
    if (!listening) return false;

    const rulesOn = mandate.rules.every((id) =>
        policy.rules.some((rule) => rule.enabled && rule.id === id)
    );

    const inferredHolds = policy.mode === "auto" && rulesOn;
    const { basis } = mandate;
    const listed = listedPerson(policy, mandate.actor) !== undefined;

    if (basis.via === "followup")
        return mandate.strength === "explicit" || inferredHolds;

    if (basis.via === "bot")
        return listedBot(policy, mandate.actor) !== undefined && inferredHolds;

    if (basis.via === "addressed") return listed;

    const cell = basis.cell ?? "unlistedUnaddressed";

    // A listed sender who addresses the agent is explicit and uses no cell. The guard above keeps an
    // inferred Mandate's own conditions.
    if (cell === "unlistedAddressed" && listed) return true;

    // A sender added to the list since acceptance moves to the listed cell.
    const current =
        cell === "unlistedUnaddressed" && listed ? "listedUnaddressed" : cell;

    if (current === "listedUnaddressed" && !listed) return false;

    const admission = admissionOf(policy, basis.source, basis.row, current);

    if (STRENGTH_ORDER[admission] < STRENGTH_ORDER[mandate.strength])
        return false;

    return mandate.strength === "explicit" || inferredHolds;
};

/** Whether the rules an assessment matched are a valid basis: at least one, and each one enabled. */
export const rulesHold = (
    policy: PolicyConfig,
    rules: ReadonlyArray<string>
): boolean =>
    rules.length > 0 &&
    rules.every((id) =>
        policy.rules.some((rule) => rule.enabled && rule.id === id)
    );

/** Whether an inferred candidate may be accepted on the rules its assessment matched. */
export const admitsInferred = (
    policy: PolicyConfig,
    rules: ReadonlyArray<string>
): boolean => policy.mode === "auto" && rulesHold(policy, rules);
