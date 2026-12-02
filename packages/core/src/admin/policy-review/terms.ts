// Owns the plain words of the Policy for the dashboard: what each tool tier, accept mode and admission answer does,
// as a person reads it beside the term. The change sentences (`changes.ts`), the sample check (`trial.ts`) and the
// Policy page all read them here, so one tier has one wording.
import type { AdmissionCell } from "../../core/models/mandate.ts";
import { admissionOf } from "../../core/policy/admission.ts";
import type {
    AcceptMode,
    Admission,
    PolicyConfig,
    ToolTier,
} from "../../core/policy/config.ts";

/** A tier in plain words: `name` stands beside the term, `does` is the whole sentence. */
export interface TierTerm {
    readonly tier: ToolTier;
    readonly name: string;
    readonly does: string;
}

/** The tiers in the order a person chooses among them: from what runs freely to what never runs. */
export const TIER_TERMS: ReadonlyArray<TierTerm> = [
    {
        tier: "read",
        name: "may read",
        does: "The call runs. Use it for tools that only read.",
    },
    {
        tier: "auto",
        name: "may run",
        does: "The call runs without a question for work a person asked for. Work that haumea started by itself still asks, unless its work rule names the tool.",
    },
    {
        tier: "confirm",
        name: "asks a person each time",
        does: "The call waits until an allowed person approves it in the conversation of the work.",
    },
    {
        tier: "deny",
        name: "never",
        does: "The call never runs. The agent is told why.",
    },
];

/** The plain name of a tier: `may run` for `auto`. */
export const tierName = (tier: ToolTier): string =>
    TIER_TERMS.find((term) => term.tier === tier)?.name ?? tier;

/**
 * How much a tier lets through: `deny` nothing, `confirm` with a person's yes, `read` and `auto` without one. A
 * change to a higher number removes a protection.
 */
export const TIER_REACH: Readonly<Record<ToolTier, number>> = {
    deny: 0,
    confirm: 1,
    read: 2,
    auto: 2,
};

/** An accept mode in plain words. */
export interface ModeTerm {
    readonly mode: AcceptMode;
    readonly name: string;
    readonly does: string;
}

export const MODE_TERMS: ReadonlyArray<ModeTerm> = [
    {
        mode: "off",
        name: "Only when asked",
        does: "haumea starts work only when an allowed person asks it. Events and messages nobody addressed to it are not looked at.",
    },
    {
        mode: "observe",
        name: "Watch, start nothing",
        does: "haumea records what it would start by itself under the work rules, and starts none of it. A person's request still runs.",
    },
    {
        mode: "auto",
        name: "Start work by itself",
        does: "haumea starts work by itself when an event matches a work rule that is on. A person's request still runs.",
    },
];

/** One cell of an admission row: which message it is about, and the answers it can have. */
export interface CellTerm {
    readonly cell: AdmissionCell;
    /** The message the cell is about, as the start of a sentence. */
    readonly message: string;
    readonly values: ReadonlyArray<Admission>;
    /** The answer of a row that does not set the cell. */
    readonly preset: Admission;
}

// A Policy with no admission row: what `admissionOf` answers for it is each cell's default.
const NO_ROWS: PolicyConfig = {
    mode: "off",
    rules: [],
    sources: {},
    tools: [],
};

export const CELL_TERMS: ReadonlyArray<CellTerm> = [
    {
        cell: "listedUnaddressed",
        message: "a message of an allowed person that does not mention haumea",
        values: ["inferred", "ignore"],
        preset: admissionOf(NO_ROWS, "", "", "listedUnaddressed"),
    },
    {
        cell: "unlistedAddressed",
        message: "a message that mentions haumea from someone not on the list",
        values: ["explicit", "inferred", "ignore"],
        preset: admissionOf(NO_ROWS, "", "", "unlistedAddressed"),
    },
    {
        cell: "unlistedUnaddressed",
        message:
            "any other message that does not mention haumea, or an event without a sender",
        values: ["inferred", "ignore"],
        preset: admissionOf(NO_ROWS, "", "", "unlistedUnaddressed"),
    },
];

/** What an admission answer does with a message, in plain words. */
export const ADMISSION_TERMS: Readonly<Record<Admission, string>> = {
    explicit: "treated as a request",
    inferred: "judged against the work rules",
    ignore: "ignored",
};

/** Everything the page shows beside a term of the Policy. */
export const TERMS = {
    tiers: TIER_TERMS,
    modes: MODE_TERMS,
    cells: CELL_TERMS,
    admission: ADMISSION_TERMS,
};
