// Tool tiers: how a tool call may run under a Mandate.
import type { Mandate } from "../models/mandate.ts";
import type { PolicyConfig, ToolRule, ToolTier } from "./config.ts";

/** A tool call as the tier check sees it: string arguments only, since globs match text. */
export interface ToolCallFacts {
    readonly tool: string;
    readonly args: ReadonlyMap<string, string>;
}

/** The first tool rule that matches the call, if one does. */
export const toolRule = (
    policy: PolicyConfig,
    call: ToolCallFacts
): ToolRule | undefined =>
    policy.tools.find((candidate) => toolRuleMatches(candidate, call));

/** The name of a message to people outside a Ticket's conversations, as the tool rules see it. */
const OUTREACH = "outreach:";

/**
 * Whether a rule of the Mandate lets the tool run without a question. The rule is one the Mandate rests on, it is
 * on in the current Policy, and its `tools` name the tool. A message to people outside the Ticket (`outreach:`)
 * is never let through this way: work that no person asked for asks before it writes to people.
 */
const ruleLets = (
    policy: PolicyConfig,
    tool: string,
    mandate: Mandate
): boolean =>
    !tool.startsWith(OUTREACH) &&
    policy.rules.some(
        (rule) =>
            rule.enabled &&
            mandate.rules.includes(rule.id) &&
            (rule.tools ?? []).some((pattern) => globMatches(pattern, tool))
    );

/**
 * Find the tier of a tool call under a Mandate. There is no default: a call that no rule matches does not run
 * (`deny`), whatever the tool says about itself. A tool server's claim that a tool only reads is not trusted to
 * let it run, replay or be polled.
 * An inferred Mandate writes without a question only where the team said so two times: the tool's tier is `auto`,
 * and a rule the Mandate rests on names the tool. Else `auto` becomes `confirm`.
 */
export const toolTier = (
    policy: PolicyConfig,
    call: ToolCallFacts,
    mandate: Mandate
): ToolTier => {
    const tier = toolRule(policy, call)?.tier ?? "deny";

    return tier === "auto" &&
        mandate.strength === "inferred" &&
        !ruleLets(policy, call.tool, mandate)
        ? "confirm"
        : tier;
};

/** The tools that no rule names: none of their calls can run. For a warning at start and for Settings. */
export const unruledTools = (
    policy: PolicyConfig,
    tools: ReadonlyArray<string>
): ReadonlyArray<string> =>
    tools.filter(
        (tool) => !policy.tools.some((rule) => globMatches(rule.tool, tool))
    );

const toolRuleMatches = (rule: ToolRule, call: ToolCallFacts): boolean => {
    if (!globMatches(rule.tool, call.tool)) return false;

    const wanted = Object.entries(rule.args ?? {});

    return wanted.every(([name, pattern]) => {
        const value = call.args.get(name);

        // A rule that lets a call run must match a value of one line: text after a line break could be anything.
        // In such a rule `*` also stops at a `/`, so `docs/*` does not reach `docs/../secrets` or a deeper path;
        // `**` crosses it. A `deny` rule matches as widely as it can, so neither gets a call past it.
        return (
            value !== undefined &&
            (rule.tier === "deny"
                ? globMatches(pattern, value)
                : !/[\r\n]/.test(value) && segmentMatches(pattern, value))
        );
    });
};

const escaped = (text: string): string =>
    text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

/**
 * Match `value` against a glob where `*` matches any text without a `/`, and `**` any text. For the arguments of a
 * rule that lets a call run: a path or a name with folders is matched one part at a time.
 */
export const segmentMatches = (pattern: string, value: string): boolean =>
    new RegExp(
        `^${pattern
            .split("**")
            .map((part) => part.split("*").map(escaped).join("[^/]*"))
            .join(".*")}$`,
        "s"
    ).test(value);

/** Match `value` against a glob where `*` matches any text, including none. */
export const globMatches = (pattern: string, value: string): boolean => {
    const parts = pattern
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));

    return new RegExp(`^${parts.join(".*")}$`, "s").test(value);
};
