// Owns what the tool rules of a Policy cover, for the Policy page: the connected tools each rule matches, a rule
// that an earlier one always decides first, and the connected tools that no rule names. The matching is the tool
// guard's own (`core/policy/tools.ts`); this file only asks it for every rule and every tool.
import type { PolicyConfig, ToolRule } from "../../core/policy/config.ts";
import {
    globMatches,
    segmentMatches,
    unruledTools,
} from "../../core/policy/tools.ts";

/** The kinds of call whose names are not tools of a server: a rule for one of them matches no connected tool. */
const NOT_A_TOOL = ["outreach:", "lesson:"];

/** What one tool rule covers. */
export interface RuleCoverage {
    /** The connected tools whose name the rule's pattern matches, whatever an earlier rule decides. */
    readonly matches: ReadonlyArray<string>;
    /**
     * Whether a pattern that matches nothing is a mistake: not for a rule about messages to people outside
     * (`outreach:`) or about lessons (`lesson:`), whose names are no tools.
     */
    readonly counted: boolean;
    /**
     * Of `matches`, the tools for which this is the first rule that names them: a call of another tool is tried
     * against an earlier rule first.
     */
    readonly first: ReadonlyArray<string>;
    /** The place (from 1) of the earlier rule that decides every call this rule could match, if there is one. */
    readonly shadowedBy: number | undefined;
}

/** What the tool rules of a Policy cover among the connected tools. */
export interface ToolCoverage {
    /** One entry for each tool rule, in the Policy's order. */
    readonly rules: ReadonlyArray<RuleCoverage>;
    /** The connected tools that no rule names: none of their calls can run. */
    readonly uncovered: ReadonlyArray<string>;
    /** Every connected tool and stored script, by the name a rule matches. */
    readonly known: ReadonlyArray<string>;
}

// A character no tool name and no pattern holds: it stands for "any text" of the narrower pattern.
const ANY = "\u0000";

/** Whether every text that the glob `narrow` matches is matched by the glob `wide` too. */
export const globCovers = (wide: string, narrow: string): boolean =>
    globMatches(wide, narrow.replaceAll("*", ANY));

/** Whether some text is matched by both globs. */
export const globsMeet = (left: string, right: string): boolean => {
    const seen = new Map<string, boolean>();

    const meet = (at: number, other: number): boolean => {
        const key = `${at}:${other}`;
        const known = seen.get(key);

        if (known !== undefined) return known;

        const a = left[at];
        const b = right[other];

        const answer =
            a === undefined && b === undefined
                ? true
                : a === "*"
                  ? meet(at + 1, other) ||
                    (b !== undefined && meet(at, other + 1))
                  : b === "*"
                    ? meet(at, other + 1) ||
                      (a !== undefined && meet(at + 1, other))
                    : a !== undefined && a === b && meet(at + 1, other + 1);

        seen.set(key, answer);

        return answer;
    };

    return meet(0, 0);
};

/**
 * Whether the argument pattern of an earlier rule matches every value that the later rule's pattern matches. A
 * `deny` rule matches as widely as it can. A rule of another tier stops `*` at a `/` and matches no value with a
 * line break, so it covers only a rule that has the same limits.
 */
const argumentCovers = (
    earlier: ToolRule,
    later: ToolRule,
    wide: string,
    narrow: string
): boolean => {
    if (earlier.tier === "deny") return globCovers(wide, narrow);

    if (later.tier === "deny") return false;

    // `**` of the narrower pattern is any text with a `/` in it; its `*` is any text without one.
    return segmentMatches(
        wide,
        narrow.replaceAll("**", `${ANY}/${ANY}`).replaceAll("*", ANY)
    );
};

/** Whether `earlier` decides every call that `later` could match, so `later` never applies. */
export const shadows = (earlier: ToolRule, later: ToolRule): boolean =>
    globCovers(earlier.tool, later.tool) &&
    Object.entries(earlier.args ?? {}).every(([name, wide]) => {
        const narrow = later.args?.[name];

        return (
            narrow !== undefined && argumentCovers(earlier, later, wide, narrow)
        );
    });

/** What the tool rules of `policy` cover among the tools named `known`. */
export const toolCoverage = (
    policy: PolicyConfig,
    known: ReadonlyArray<string>
): ToolCoverage => ({
    rules: policy.tools.map((rule, index) => {
        const shadow = policy.tools
            .slice(0, index)
            .findIndex((earlier) => shadows(earlier, rule));

        const matches = known.filter((tool) => globMatches(rule.tool, tool));

        return {
            matches,
            first: matches.filter(
                (tool) =>
                    !policy.tools
                        .slice(0, index)
                        .some((earlier) => globMatches(earlier.tool, tool))
            ),
            counted: !NOT_A_TOOL.some((prefix) => rule.tool.startsWith(prefix)),
            shadowedBy: shadow === -1 ? undefined : shadow + 1,
        };
    }),
    uncovered: unruledTools(policy, known),
    known,
});
