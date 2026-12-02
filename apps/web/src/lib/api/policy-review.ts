// Owns the contracts and the calls of the Policy page's checks: what a draft would change, what its tool rules
// cover, what a Policy decides for a sample, and the saved revisions with what each one changed. Every call only
// reads; haumea runs no tool and stores nothing for them.
import type { PolicyConfig, PolicyRevision } from "@/lib/api/policy";
import {
    ReadError,
    REQUEST_FAILED,
    UNREACHABLE,
    read,
} from "@/lib/api/request";

/** The section of the Policy page a change is about. */
export type PolicySection = "work" | "people" | "tools";

/** One change as a sentence. Text between backticks is a name of the Policy. */
export interface PolicyChange {
    section: PolicySection;
    text: string;
    /** The change removes a protection. */
    widening: boolean;
}

/** What one tool rule covers among the connected tools. */
export interface RuleCoverage {
    matches: string[];
    /** Of `matches`, the tools for which this is the first rule that names them. */
    first: string[];
    /** Whether a rule that matches nothing is a mistake: not for a rule about messages outside or lessons. */
    counted: boolean;
    /** The place, from 1, of the earlier rule that decides every call this rule could match. */
    shadowedBy?: number | undefined;
}

/** A tool tier in plain words. */
export interface TierTerm {
    tier: string;
    name: string;
    does: string;
}

/** An accept mode in plain words. */
export interface ModeTerm {
    mode: string;
    name: string;
    does: string;
}

/** One cell of an admission row: the message it is about and the answers it can have. */
export interface CellTerm {
    cell: "listedUnaddressed" | "unlistedAddressed" | "unlistedUnaddressed";
    message: string;
    values: string[];
    /** The answer of a row that does not set the cell. */
    preset: string;
}

/** The plain words beside each term of the Policy. */
export interface PolicyTerms {
    tiers: TierTerm[];
    modes: ModeTerm[];
    cells: CellTerm[];
    admission: Record<string, string>;
}

/** The review of a draft against a saved revision. */
export interface PolicyReview {
    /** The revision the draft was compared with. */
    revision: number;
    changes: PolicyChange[];
    /** What a save leaves alone. */
    unaffected: string[];
    tools: {
        /** One entry for each tool rule of the draft, in order. */
        rules: RuleCoverage[];
        /** The connected tools that no rule names. */
        uncovered: string[];
        /** Every connected tool and stored script. */
        known: string[];
    };
    terms: PolicyTerms;
    /** Why haumea would refuse to store the draft. */
    problem?: string;
}

/** A body that haumea could not read as a Policy or as a sample, with the sentence for a person. */
export interface Unreadable {
    invalid: string;
}

/** What a Policy decides for a sample. */
export interface Verdict {
    answer: string;
    passes: boolean;
    said: string;
    steps: string[];
}

/** The answers of the draft and of the Policy in force for one sample. */
export interface Trial {
    draft: Verdict;
    applied: Verdict;
    same: boolean;
}

/** A JSON value of a sample, as a person typed it. */
export type SampleValue =
    | string
    | number
    | boolean
    | null
    | SampleValue[]
    | { [name: string]: SampleValue };

/** The fields of a sample: the arguments of a call, or the facts of an event. */
export interface SampleFields {
    [name: string]: SampleValue;
}

/** A sample to try: a tool call, or an event of a Source. */
export type Sample =
    | { call: { tool: string; args: SampleFields } }
    | { event: SampleFields };

/** What a check sends: the draft, and what to compare or try it with. */
interface Check {
    policy: PolicyConfig;
    against?: number;
    call?: { tool: string; args: SampleFields };
    event?: SampleFields;
}

/** A saved revision with what its save changed. The oldest listed one may have no `changes`. */
export interface RevisionEntry extends PolicyRevision {
    changes?: PolicyChange[];
}

/** Whether an answer says that haumea could not read what was sent. */
export const unreadable = (
    answer: PolicyReview | Trial | Unreadable
): answer is Unreadable => "invalid" in answer;

// A check sends a Policy in the body, so it is a POST, and it carries the header of an action. It still only reads.
const ask = async <T>(path: string, body: Check): Promise<T> => {
    let response: Response;

    try {
        response = await fetch(path, {
            method: "POST",
            headers: {
                "x-haumea-admin": "1",
                "content-type": "application/json",
            },
            body: JSON.stringify(body),
        });
    } catch {
        throw new ReadError(UNREACHABLE);
    }

    if (!response.ok) throw new ReadError(REQUEST_FAILED);

    try {
        // SAFETY: the page and haumea's dashboard API are one build; each path answers the shape its caller names.
        return (await response.json()) as T;
    } catch {
        throw new ReadError(REQUEST_FAILED);
    }
};

/** Calls the checks of the Policy page. */
export const policyApi = {
    /** What `policy` would change against the Policy in force, or against the revision `against`. */
    review: (policy: PolicyConfig, against?: number) =>
        ask<PolicyReview | Unreadable>(
            "/api/policy/review",
            against === undefined ? { policy } : { policy, against }
        ),
    /** What `policy` and the Policy in force each decide for `sample`. */
    try: (policy: PolicyConfig, sample: Sample) =>
        ask<Trial | Unreadable>("/api/policy/try", { policy, ...sample }),
    revisions: () => read<RevisionEntry[]>("/api/policy/revisions"),
};
