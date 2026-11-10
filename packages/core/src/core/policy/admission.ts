// The people and bots on a Source's lists, and the admission cells of its receiving scopes.
import type { AdmissionCell } from "../models/mandate.ts";
import type { ActorRef } from "../models/refs.ts";
import type { Admission, Listed, PolicyConfig } from "./config.ts";

const ADMISSION_DEFAULTS: Readonly<Record<AdmissionCell, Admission>> = {
    listedUnaddressed: "inferred",
    unlistedAddressed: "ignore",
    unlistedUnaddressed: "ignore",
};

/** The order of strengths: an admission grants at most its own. */
export const STRENGTH_ORDER: Readonly<Record<Admission, number>> = {
    ignore: 0,
    inferred: 1,
    explicit: 2,
};

/** Find an allowed person on the actor's Source. */
export const listedPerson = (
    policy: PolicyConfig,
    actor: ActorRef
): Listed | undefined =>
    policy.sources[actor.source]?.allowed.find((entry) =>
        sameId(entry.id, actor.id)
    );

/** Find a listed bot on the actor's Source. */
export const listedBot = (
    policy: PolicyConfig,
    actor: ActorRef
): Listed | undefined =>
    policy.sources[actor.source]?.bots.find((entry) =>
        sameId(entry.id, actor.id)
    );

const sameId = (left: string, right: string): boolean =>
    left.toLowerCase() === right.toLowerCase();

/** The admission cell of a person's message. */
export const admissionCell = (
    allowed: boolean,
    addressed: boolean
): AdmissionCell => {
    if (allowed) return "listedUnaddressed";

    return addressed ? "unlistedAddressed" : "unlistedUnaddressed";
};

/** What a receiving scope grants a cell, or the cell's default. */
export const admissionOf = (
    policy: PolicyConfig,
    source: string,
    row: string,
    cell: AdmissionCell
): Admission =>
    policy.sources[source]?.admission[row]?.[cell] ?? ADMISSION_DEFAULTS[cell];
