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

/** The admission row that holds for every place of a Source that has no row of its own. */
export const ANY_ROW = "*";

/**
 * What a receiving scope grants a cell: the row of the place itself, else the row `*` of its Source, else the
 * cell's default. A place with a row of its own takes nothing from `*`, also for a cell that its row leaves out:
 * its row is the whole answer, so a wide `*` cannot open a place that a person set up as narrow.
 */
export const admissionOf = (
    policy: PolicyConfig,
    source: string,
    row: string,
    cell: AdmissionCell
): Admission => {
    const rows = policy.sources[source]?.admission;
    const own = rows?.[row] ?? rows?.[ANY_ROW];

    return own?.[cell] ?? ADMISSION_DEFAULTS[cell];
};
