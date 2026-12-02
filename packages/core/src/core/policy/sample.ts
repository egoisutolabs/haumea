// The sample check: what the Policy would decide for one event, with no model call, no tool run and nothing
// written. It asks the gate and the judgement themselves (`gate.ts`, `judge.ts`), so its answer is theirs. The
// command `haumea policy rule test` prints it, and the admin API can answer it for the Policy page.
import type { Admitted } from "../batch.ts";
import type { MandateBasis } from "../models/mandate.ts";
import type { Trigger } from "../models/trigger.ts";
import { Assessment } from "../ports.ts";
import type { PolicyConfig } from "./config.ts";
import { gate, whenMismatch } from "./gate.ts";
import { judge } from "./judge.ts";
import { reasonText } from "./reasons.ts";

/** What one rule would decide for the event. */
export interface RuleCheck {
    readonly id: string;
    readonly enabled: boolean;
    /** The event can be accepted under this rule: it is enabled and its `when` holds, or it has none. */
    readonly canMatch: boolean;
    /** An accept of the assessor under this rule would open a Ticket. */
    readonly opens: boolean;
    /** Why, as a sentence. */
    readonly said: string;
}

/** What the gate decides for the event, before any model call. */
export interface GateCheck {
    readonly admitted: boolean;
    /** With what strength the event is admitted: `explicit` is a person's request, which needs no rule. */
    readonly strength?: "explicit" | "inferred";
    /** The code of a refusal, as a Decision would record it. */
    readonly reason?: string;
    readonly said: string;
}

/** The whole answer for one event. */
export interface SampleCheck {
    readonly gate: GateCheck;
    readonly rules: ReadonlyArray<RuleCheck>;
    /** Whether an accept of the assessor would open a Ticket for this event. */
    readonly opens: boolean;
    /** The answer in one sentence. */
    readonly said: string;
}

const accept = (rules: ReadonlyArray<string>) =>
    Assessment.Accept({
        title: "",
        scope: "",
        rules,
        acknowledgement: "",
        reason: "",
    });

const VIA = {
    addressed: "an allowed person addressed haumea",
    admission: "the admission table of its row admits it",
    followup: "it follows up on a Thread that has an open Ticket",
    bot: "its sender is on the bots list",
} satisfies Record<MandateBasis["via"], string>;

/**
 * What the Policy would decide for `trigger`. `threadHasTickets` says that the event's Thread has an open Ticket,
 * which the gate reads for a follow-up; a sample has none unless the caller says so.
 */
export const sampleCheck = (
    policy: PolicyConfig,
    trigger: Trigger,
    threadHasTickets = false
): SampleCheck => {
    const result = gate(policy, trigger, threadHasTickets);

    const rules = (opensUnder: (id: string) => string | undefined) =>
        policy.rules.map((rule): RuleCheck => {
            const base = { id: rule.id, enabled: rule.enabled };
            const none = { ...base, canMatch: false, opens: false };

            if (!rule.enabled)
                return {
                    ...none,
                    said: `off. Enable it: haumea policy rule enable ${rule.id}`,
                };

            const mismatch = whenMismatch(rule.when, trigger);

            if (mismatch !== undefined)
                return { ...none, said: `does not match: ${mismatch}.` };

            const how =
                rule.when === undefined
                    ? "can match: it has no `when`, so the assessor (the model) alone decides whether the event is its work"
                    : "matches: every condition of its `when` holds";

            const refused = opensUnder(rule.id);

            return {
                ...base,
                canMatch: true,
                opens: refused === undefined,
                said:
                    refused === undefined
                        ? `${how}. An accept of the assessor under it opens a Ticket.`
                        : `${how}. It starts no work: ${refused}`,
            };
        });

    if (result._tag === "Refused") {
        const said = reasonText(result.reason, trigger, result.detail);

        return {
            gate: { admitted: false, reason: result.reason, said },
            rules: rules(() => "the gate refuses the event before any rule."),
            opens: false,
            said: `No work would start. ${said}`,
        };
    }

    const entry: Admitted = {
        trigger,
        strength: result.strength,
        basis: result.basis,
    };

    const admitted: Admitted =
        result.rules === undefined ? entry : { ...entry, rules: result.rules };

    const gateSaid = `admitted as ${result.strength === "explicit" ? "a person's request (explicit)" : "an event nobody asked for (inferred)"}: ${VIA[result.basis.via]}.`;

    const gateCheck: GateCheck = {
        admitted: true,
        strength: result.strength,
        said: gateSaid,
    };

    if (result.strength === "explicit")
        return {
            gate: gateCheck,
            rules: rules(() => undefined).map((rule) => ({
                ...rule,
                opens: false,
                said: "not asked: a person's request needs no rule.",
            })),
            opens: true,
            said: "An accept of the assessor (the model) would open a Ticket: a person's request needs no rule.",
        };

    const checked = rules((id) => {
        const judged = judge(accept([id]), admitted, policy);

        return judged._tag === "Open"
            ? undefined
            : reasonText(judged.reason, trigger);
    });

    const opening = checked.filter((rule) => rule.opens);

    // The judgement of an accept that names no rule says why nothing opens when no rule would.
    const unnamed = judge(accept([]), admitted, policy);

    return {
        gate: gateCheck,
        rules: checked,
        opens: opening.length > 0,
        said:
            opening.length > 0
                ? `An accept of the assessor (the model) would open a Ticket under the rule${opening.length > 1 ? "s" : ""} ${opening.map((rule) => rule.id).join(", ")}.`
                : `No work would start. ${reasonText(unnamed._tag === "Open" ? "" : unnamed.reason, trigger)}`,
    };
};
