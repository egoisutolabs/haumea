// Rule filters: the `when` of a rule says which events it can match, from the fields a Trigger carries. The gate
// refuses an event no rule can match, with no model call, and narrows the rules an inferred accept may name.
// (haumea's own; dsh matches rules by the model only.)
import { Schema } from "effect";
import type { Trigger } from "../models/trigger.ts";
import type { PolicyConfig, Rule, When } from "./config.ts";
import { globMatches } from "./tools.ts";

const oneOf = (
    wanted: string | ReadonlyArray<string> | undefined,
    value: string
): boolean =>
    wanted === undefined ||
    (Schema.is(Schema.String)(wanted) ? [wanted] : wanted).some((pattern) =>
        globMatches(pattern, value)
    );

/** Whether a rule's `when` holds for a Trigger. A rule without `when` holds for every Trigger. */
export const whenHolds = (
    when: When | undefined,
    trigger: Trigger
): boolean => {
    if (when === undefined) return true;

    if (!oneOf(when.source, trigger.source)) return false;

    if (!oneOf(when.row, trigger.scope.row)) return false;

    if (when.signal !== undefined && (trigger.signal ?? "none") !== when.signal)
        return false;

    for (const [key, pattern] of Object.entries(when.meta ?? {})) {
        const value = trigger.meta?.[key];

        if (value === undefined || !globMatches(pattern, value)) return false;
    }

    return true;
};

/**
 * The enabled rules an inferred Trigger may be accepted under: each rule without a `when` (the model decides whether
 * it matches), and each rule whose `when` holds. A rule whose `when` does not hold is never among them, whatever
 * the other rules are: `when` is a boundary of its own rule. `undefined` when no rule is enabled; an empty list
 * means no rule can match the Trigger.
 */
export const matchingRules = (
    policy: PolicyConfig,
    trigger: Trigger
): ReadonlyArray<string> | undefined => {
    const enabled = policy.rules.filter((rule: Rule) => rule.enabled);

    // No rule at all is not "no rule matches": the model may still attach the event to a Ticket.
    if (enabled.length === 0) return undefined;

    return enabled
        .filter(
            (rule) => rule.when === undefined || whenHolds(rule.when, trigger)
        )
        .map((rule) => rule.id);
};
