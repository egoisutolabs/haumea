// A Mandate: what an accepted Eval grants a Ticket, and the gate decision it rests on.
import { Schema } from "effect";
import { ActorRef } from "./refs.ts";

/** How strong the basis of a request is: a person asked, or the agent inferred work from a rule. */
export const Strength = Schema.Literals(["explicit", "inferred"]);

export type Strength = typeof Strength.Type;

/** The admission-table cell that admitted a Trigger. */
export const AdmissionCell = Schema.Literals([
    "listedUnaddressed",
    "unlistedAddressed",
    "unlistedUnaddressed",
]);

export type AdmissionCell = typeof AdmissionCell.Type;

/** How the gate admitted the Trigger that a Mandate rests on. Revalidation reads it. */
export const MandateBasis = Schema.Struct({
    via: Schema.Literals(["addressed", "followup", "admission", "bot"]),
    source: Schema.String,
    row: Schema.String,
    cell: Schema.optionalKey(AdmissionCell),
});

export type MandateBasis = typeof MandateBasis.Type;

/** What an accept grants. It is immutable: wider scope needs a new Ticket. */
export const Mandate = Schema.Struct({
    policyVersion: Schema.String,
    strength: Strength,
    actor: ActorRef,
    basis: MandateBasis,
    /** The rules an assessment matched. Empty for an explicit request. */
    rules: Schema.Array(Schema.String),
    scope: Schema.String,
    /** For an explicit Mandate: the person's words that asked for the work. */
    evidence: Schema.optionalKey(Schema.String),
});

export type Mandate = typeof Mandate.Type;
