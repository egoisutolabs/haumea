// The judgement of an Eval: what the Policy lets an assessment become. Pure steps; the Engine reads the records in
// its transaction, asks these, and carries out the answer.
import { Data } from "effect";
import type { Admitted } from "../batch.ts";
import type { Mandate } from "../models/mandate.ts";
import { Assessment } from "../ports.ts";
import { policyVersion, type PolicyConfig } from "./config.ts";
import { admitsInferred, rulesHold } from "./mandate.ts";

export { attachRefusal, stopRefusal, type AttachFacts } from "./refusals.ts";

/** What the Engine does with an assessment, after the Policy judged it. */
export type Judgement = Data.TaggedEnum<{
    /** Open a Ticket under this Mandate. */
    Open: {
        readonly mandate: Mandate;
        readonly title: string;
        readonly acknowledgement: string;
        readonly reason: string;
    };
    /** Route the batch to an existing Ticket; `attachRefusal` checks the target. */
    Attach: { readonly ticketId: string; readonly reason: string };
    /** Stop a Ticket of the Thread; `stopRefusal` checks the request and the target. */
    Stop: { readonly ticketId: string; readonly reason: string };
    /** No work and no answer. `wouldAccept`: auto mode would have accepted it (observe mode only). */
    Ignore: { readonly reason: string; readonly wouldAccept: boolean };
    /** No work, and a short answer to the person who addressed the agent. */
    Reply: { readonly reason: string; readonly text: string };
}>;

export const Judgement = Data.taggedEnum<Judgement>();

/**
 * Judge an assessment of the batch's primary Trigger:
 * - an inferred accept needs auto mode and enabled matched rules; in observe mode it counts as `wouldAccept`;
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

    return Assessment.$match(assessment, {
        Accept: (verdict) => {
            // A Trigger that names its one rule, such as a schedule's run, is accepted only under that rule.
            const only = trigger.rule;

            if (only !== undefined && !verdict.rules.includes(only))
                return Judgement.Ignore({
                    reason: `a run of this schedule is accepted only under its rule ${only}`,
                    wouldAccept: false,
                });

            const rules = only === undefined ? verdict.rules : [only];

            // The rule filters let the event match these rules only (`when`): an accept under another is refused.
            const allowed = admitted.rules;

            if (
                allowed !== undefined &&
                !rules.every((id) => allowed.includes(id))
            )
                return Judgement.Ignore({
                    reason: `the event does not match the rule${rules.length > 1 ? "s" : ""} ${rules.join(", ")} (when)`,
                    wouldAccept: false,
                });

            if (!explicit && !admitsInferred(policy, rules)) {
                return Judgement.Ignore({
                    reason: verdict.reason,
                    wouldAccept:
                        policy.mode === "observe" && rulesHold(policy, rules),
                });
            }

            const mandate: Mandate = {
                policyVersion: policyVersion(policy),
                strength,
                actor: trigger.actor,
                basis,
                rules: explicit ? [] : rules,
                scope: verdict.scope,
            };

            const evidence = verdict.evidence?.trim() ?? "";

            return Judgement.Open({
                mandate:
                    explicit && evidence !== ""
                        ? { ...mandate, evidence }
                        : mandate,
                title: verdict.title,
                acknowledgement: explicit ? verdict.acknowledgement : "",
                reason: verdict.reason,
            });
        },
        Attach: (verdict) => Judgement.Attach(verdict),
        Stop: (verdict) => Judgement.Stop(verdict),
        Ignore: (verdict) =>
            Judgement.Ignore({ reason: verdict.reason, wouldAccept: false }),
        // A person who addressed the agent gets a short answer, not silence. Nobody else gets one.
        Chat: (verdict) => {
            const text = verdict.reply.trim();

            return explicit && text !== ""
                ? Judgement.Reply({ reason: verdict.reason, text })
                : Judgement.Ignore({
                      reason: verdict.reason,
                      wouldAccept: false,
                  });
        },
    });
};
