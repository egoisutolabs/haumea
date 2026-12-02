// Owns what a person reads for the Policy's decision about a tool: the word of the row, the sentence of the
// tier, and the group the filter sorts it into. The decision itself comes from the API (`rules`, `open`).
import { type ToolView } from "@/lib/api/settings";
import { type RowWord } from "@/components/open-rows";
import { tierWords } from "@/lib/words/tiers";

/** The groups the Tools list filters by. `blocked` is first: a tool nobody can call is what a person looks for. */
export const PERMISSIONS = ["blocked", "asks", "runs"] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** The sentence of a tier, from the one mapping of the tiers' words. */
export const tierMeaning = (tier: string): string => tierWords(tier).meaning;

/** The tier that decides first, from the answer of this haumea or of an older one. */
export const firstTier = (tool: ToolView): string | undefined =>
    tool.rules === undefined
        ? tool.tiers.find((entry) => entry.rule !== undefined)?.tier
        : tool.rules[0]?.tier;

/** The group of a tool: nobody can call it, a person approves each call, or it runs. */
export const permissionOf = (tool: ToolView): Permission => {
    const tier = firstTier(tool);

    if (tier === undefined || tier === "deny") return "blocked";

    return tier === "confirm" ? "asks" : "runs";
};

/** The word and the tone of a tool's row. A tool without a rule needs a person: the accent says so. */
export const permissionWord = (tool: ToolView): RowWord => {
    const tier = firstTier(tool);

    if (tier === undefined) return { word: "cannot be called", tone: "act" };

    if (tier === "deny") return { word: "never runs", tone: "quiet" };

    if (tier === "confirm") return { word: "asks a person", tone: "done" };

    return {
        word: tier === "read" ? "runs, reads only" : "runs",
        tone: "done",
    };
};

/** The label of each group in the filter. */
export const PERMISSION_LABEL: Readonly<Record<Permission, string>> = {
    blocked: "Cannot be called",
    asks: "Asks a person",
    runs: "Runs",
};
