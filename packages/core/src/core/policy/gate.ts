// The gate: the deterministic first layer of an Eval. It decides whether a Trigger may originate work, and with what
// strength, before any model call. It has rules for each kind of sender (a person, and a bot or an event without a
// sender), and rule filters: the `when` of a rule says which events it can match, from the fields a Trigger carries.
// The gate refuses an event no rule can match, and narrows the rules an inferred accept may name (haumea's own; dsh
// matches rules by the model only).
import type { Trigger } from "../models/trigger.ts";
import type { MandateBasis, Strength } from "../models/mandate.ts";
import type { PolicyConfig, Rule, When } from "./config.ts";
import { globMatches } from "./tools.ts";
import {
    admissionCell,
    admissionOf,
    listedBot,
    listedPerson,
} from "./admission.ts";

const oneOf = (
    wanted: string | ReadonlyArray<string> | undefined,
    value: string
): boolean =>
    wanted === undefined ||
    (typeof wanted === "string" ? [wanted] : wanted).some((pattern) =>
        globMatches(pattern, value)
    );

/**
 * The first condition of a rule's `when` that a Trigger does not meet, as a clause a person reads, or nothing when
 * every condition holds. The order is the order of the checks: source, row, signal, then each `meta` key.
 */
export const whenMismatch = (
    when: When | undefined,
    trigger: Trigger
): string | undefined => {
    if (when === undefined) return undefined;

    if (!oneOf(when.source, trigger.source))
        return `\`source\` is ${shown(when.source)}, and this event came from ${trigger.source}`;

    if (!oneOf(when.row, trigger.scope.row))
        return `\`row\` is ${shown(when.row)}, and this event came in on the row ${trigger.scope.row}`;

    if (when.signal !== undefined && (trigger.signal ?? "none") !== when.signal)
        return `\`signal\` is ${when.signal}, and this event ${trigger.signal === undefined ? "has no signal" : `has the signal ${trigger.signal}`}`;

    for (const [key, pattern] of Object.entries(when.meta ?? {})) {
        const value = trigger.meta?.[key];

        if (value === undefined)
            return `\`meta.${key}\` is ${pattern}, and this event has no ${key}`;

        if (!globMatches(pattern, value))
            return `\`meta.${key}\` is ${pattern}, and this event has ${key} ${value}`;
    }

    return undefined;
};

const shown = (wanted: string | ReadonlyArray<string> | undefined): string =>
    typeof wanted === "string" ? wanted : (wanted ?? []).join(" or ");

/** Whether a rule's `when` holds for a Trigger. A rule without `when` holds for every Trigger. */
export const whenHolds = (when: When | undefined, trigger: Trigger): boolean =>
    whenMismatch(when, trigger) === undefined;

/** How many rules a refusal names with the condition that left the event out; the others are counted. */
const MISMATCHES_SAID = 5;

/**
 * Why no enabled rule matches a Trigger: for each rule, the first condition of its `when` that fails. The detail
 * of a `no_rule_matches` refusal.
 */
export const mismatchesText = (
    policy: PolicyConfig,
    trigger: Trigger
): string => {
    const all = policy.rules.flatMap((rule: Rule) => {
        const mismatch = rule.enabled
            ? whenMismatch(rule.when, trigger)
            : undefined;

        return mismatch === undefined
            ? []
            : [
                  `The rule ${rule.id} is enabled but its \`when\` does not match this event: ${mismatch}.`,
              ];
    });

    const more = all.length - MISMATCHES_SAID;

    return [
        ...all.slice(0, MISMATCHES_SAID),
        ...(more > 0
            ? [`${more} more rule${more === 1 ? "" : "s"} did not match.`]
            : []),
    ].join(" ");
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

/** The result of the gate: the deterministic first layer of an Eval. */
export type GateResult =
    /**
     * `rules`: for an inferred Trigger, the enabled rules whose `when` holds, when every enabled rule has one.
     * `refusedAlone`: for an inferred follow-up, the refusal the same event gets on a Thread without Tickets: it
     * may reach the Thread's Tickets, and it may open no work.
     */
    | {
          readonly _tag: "Admitted";
          readonly strength: Strength;
          readonly basis: MandateBasis;
          readonly rules?: ReadonlyArray<string>;
          readonly refusedAlone?: Refused;
      }
    | ({ readonly _tag: "Refused" } & Refused);

/** A refusal of the gate. `detail`: what the code alone does not say, such as each rule's condition that failed. */
export interface Refused {
    readonly reason: string;
    readonly detail?: string;
}

export const gateHuman = (
    policy: PolicyConfig,
    trigger: Trigger,
    threadHasTickets: boolean
): GateResult => {
    const allowed = listedPerson(policy, trigger.actor) !== undefined;
    const addressed = trigger.addressed !== undefined;
    const { row, observed } = trigger.scope;
    const source = trigger.source;

    if (allowed && addressed) {
        return {
            _tag: "Admitted",
            strength: "explicit",
            basis: { via: "addressed", source, row },
        };
    }

    const cell = admissionCell(allowed, addressed);
    // An unaddressed message counts only where the Source receives every message.
    const receivable = addressed || observed;

    const admission = receivable
        ? admissionOf(policy, source, row, cell)
        : "ignore";

    const basis: MandateBasis = { via: "admission", source, row, cell };

    // An explicit cell comes first, so the Tickets on a Thread never weaken an explicit request.
    if (admission === "explicit")
        return { _tag: "Admitted", strength: "explicit", basis };

    // A direct chat belongs to its one sender, and an unlisted follow-up needs an accept mode other than off.
    const directFromStranger = trigger.addressed === "direct" && !allowed;

    if (
        !directFromStranger &&
        (allowed || policy.mode !== "off") &&
        threadHasTickets
    ) {
        const strength = allowed ? "explicit" : "inferred";

        return {
            _tag: "Admitted",
            strength,
            basis: { via: "followup", source, row },
        };
    }

    if (admission === "inferred" && policy.mode !== "off") {
        return { _tag: "Admitted", strength: "inferred", basis };
    }

    return {
        _tag: "Refused",
        reason: allowed ? "not_addressed" : "not_allowed",
    };
};

export const gateMachine = (
    policy: PolicyConfig,
    trigger: Trigger
): GateResult => {
    const { row, observed } = trigger.scope;
    const source = trigger.source;
    const senderless = trigger.actor.id === "";
    const bot = senderless ? undefined : listedBot(policy, trigger.actor);

    if (!senderless && bot === undefined)
        return { _tag: "Refused", reason: "bot_not_listed" };

    if (trigger.addressed === undefined && !observed)
        return { _tag: "Refused", reason: "not_addressed" };

    if (policy.mode === "off") return { _tag: "Refused", reason: "mode_off" };

    if (bot !== undefined)
        return {
            _tag: "Admitted",
            strength: "inferred",
            basis: { via: "bot", source, row },
        };

    // A senderless event, such as a monitor alert, uses the last cell of its row.
    if (
        admissionOf(policy, source, row, "unlistedUnaddressed") !== "inferred"
    ) {
        return { _tag: "Refused", reason: "admission_ignored" };
    }

    const basis: MandateBasis = {
        via: "admission",
        source,
        row,
        cell: "unlistedUnaddressed",
    };

    return { _tag: "Admitted", strength: "inferred", basis };
};

/** Decide whether a Trigger may originate work, and with what strength. */
export const gate = (
    policy: PolicyConfig,
    trigger: Trigger,
    threadHasTickets: boolean
): GateResult => {
    if (!trigger.actor.human)
        return filtered(policy, trigger, gateMachine(policy, trigger));

    const result = gateHuman(policy, trigger, threadHasTickets);

    return result._tag === "Admitted" &&
        result.strength === "inferred" &&
        result.basis.via === "followup"
        ? followUp(policy, trigger, result)
        : filtered(policy, trigger, result);
};

/**
 * An inferred follow-up: a message of a person the Policy does not obey, on a Thread with an open Ticket. The
 * Tickets of the Thread admit it, so that an Eval can route it to them; they do not widen what the event may
 * open. It opens work only where the same event would without them: under a rule whose `when` holds, with a
 * sender the admission table admits. Where the gate refuses the event alone, it carries that refusal.
 */
const followUp = (
    policy: PolicyConfig,
    trigger: Trigger,
    result: GateResult & { readonly _tag: "Admitted" }
): GateResult => {
    const alone = filtered(policy, trigger, gateHuman(policy, trigger, false));

    if (alone._tag === "Refused") {
        const { _tag: _refused, ...refusedAlone } = alone;

        return { ...result, rules: [], refusedAlone };
    }

    return alone.rules === undefined
        ? result
        : { ...result, rules: alone.rules };
};

/**
 * The rule filters (`when`): an inferred Trigger that no enabled rule can match is refused with no model call, and
 * one some rules can match carries them. An explicit request never goes through the filters. An inferred
 * follow-up goes through them for what it may open (`followUp`).
 */
const filtered = (
    policy: PolicyConfig,
    trigger: Trigger,
    result: GateResult
): GateResult => {
    if (result._tag !== "Admitted") return result;

    if (result.strength !== "inferred") return result;

    const rules = matchingRules(policy, trigger);

    if (rules === undefined) return result;

    if (rules.length === 0)
        return {
            _tag: "Refused",
            reason: "no_rule_matches",
            detail: mismatchesText(policy, trigger),
        };

    return { ...result, rules };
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

    if (result._tag !== "Admitted") return "none";

    if (result.strength === "explicit") return "request";

    // A message the gate admits for itself, such as one in an observed channel, is its own candidate.
    return result.basis.via === "followup" ? "context" : "none";
};
