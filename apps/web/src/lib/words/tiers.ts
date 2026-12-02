// Owns the words for the four tiers of a tool permission. The Policy records `read`, `auto`, `confirm` and
// `deny`; a person reads what each does. The recorded name stays in a hint, one time, for whoever edits the file.

/** What a person reads for a tier. */
export interface TierWords {
    /** The name on a control: "May read". */
    label: string;
    /** What a call does under it, as the end of "the rule says: …". */
    sentence: string;
    /** The same as a whole sentence about a tool. */
    meaning: string;
}

const TIERS = {
    read: {
        label: "May read",
        sentence: "it runs without a question, because it only reads.",
        meaning: "Runs without a question. It only reads.",
    },
    auto: {
        label: "May run",
        sentence:
            "it runs without a question when a person asked for the work.",
        meaning:
            "Runs without a question when a person asked for the work. For work nobody asked for, haumea asks first.",
    },
    confirm: {
        label: "Asks a person",
        sentence: "a person approves each call.",
        meaning: "A person approves each call.",
    },
    deny: {
        label: "Never",
        sentence: "it never runs.",
        meaning: "Never runs.",
    },
} satisfies Readonly<Record<string, TierWords>>;

const KNOWN = new Map<string, TierWords>(Object.entries(TIERS));

/** The words of a tier. A tier this page does not know is named as it is. */
export const tierWords = (tier: string): TierWords =>
    KNOWN.get(tier) ?? {
        label: tier,
        sentence: `its tier is ${tier}.`,
        meaning: `The tier is ${tier}.`,
    };

/** The hint that keeps the recorded name: "confirm in the Policy file". */
export const tierHint = (tier: string): string => `${tier} in the Policy file`;
