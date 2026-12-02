// A Decision: the recorded result of one Eval.
import { Schema } from "effect";

/** The result of an Eval. */
export const DecisionKind = Schema.Literals([
    "accept",
    "attach",
    "ignore",
    "stop",
    "unavailable",
]);

export type DecisionKind = typeof DecisionKind.Type;

/**
 * What the assessor (the model) said about the message, kept when the Policy made the Decision something else: the
 * Decision's `reason` is then the Policy's own, and this is the model's assessment, labeled as such for a reader.
 */
export const Assessed = Schema.Struct({
    /** The outcome the model asked for. */
    outcome: Schema.Literals(["accept", "attach", "stop", "ignore", "chat"]),
    /** The model's reason, in its words. */
    reason: Schema.String,
});

export type Assessed = typeof Assessed.Type;

export const Decision = Schema.Struct({
    id: Schema.String,
    threadKey: Schema.String,
    /** The primary Trigger: the one that gave the batch its strength. */
    triggerId: Schema.String,
    /** Every Trigger of the batch, when the Eval had more than one. */
    triggerIds: Schema.optionalKey(Schema.Array(Schema.String)),
    kind: DecisionKind,
    reason: Schema.String,
    /**
     * What a refusal's code does not say of this message, in sentences: for `no_rule_matches`, each enabled rule
     * with the condition of its `when` that left the event out, under the Policy of that moment.
     */
    detail: Schema.optionalKey(Schema.String),
    policyVersion: Schema.String,
    ticketId: Schema.optionalKey(Schema.String),
    /** An `unavailable` Decision a person dismissed from the overview (dsh `dismiss`). */
    dismissed: Schema.optionalKey(Schema.Boolean),
    /** Set when an inferred candidate would have been accepted in `auto` mode. */
    wouldAccept: Schema.optionalKey(Schema.Boolean),
    /** The model's assessment, when the Policy decided otherwise (`reason` is then the Policy's). */
    assessed: Schema.optionalKey(Assessed),
    at: Schema.String,
    /**
     * The judgments that this one replaced, oldest first: a message that is assessed again keeps what was decided
     * before (dsh records each evaluation). At most `EARLIER_KEPT`.
     */
    earlier: Schema.optionalKey(
        Schema.Array(
            Schema.Struct({
                kind: DecisionKind,
                reason: Schema.String,
                policyVersion: Schema.String,
                ticketId: Schema.optionalKey(Schema.String),
                assessed: Schema.optionalKey(Assessed),
                at: Schema.String,
            })
        )
    ),
});

/** How many earlier judgments a Decision keeps. */
export const EARLIER_KEPT = 20;

export type Decision = typeof Decision.Type;
