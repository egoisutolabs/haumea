// One tool as a person reads it before writing a tool rule or a `call` line: where it comes from, how the Policy
// in force decides a call of it and which rule decides, its arguments, and one example call. `haumea tools` and
// the Tools tab of the dashboard's Settings both show this view, so the two never say different things.
import type { AgentTool } from "../agent/tool.ts";
import type { PolicyConfig } from "../core/policy/config.ts";
import { globMatches } from "../core/policy/tools.ts";
import {
    argumentsOf,
    exampleArguments,
    type Argument,
} from "./tools/arguments.ts";

/** What the view says of a tool no rule names. */
export const NO_RULE = "no rule: cannot be called";

/** Where a tool comes from: a tool server of the config, or a plugin. */
export interface ToolOrigin {
    readonly kind: "server" | "plugin";
    readonly name: string;
}

/** One rule that can decide a call of a tool, in the order the Policy tries them. */
export interface DecidingRule {
    /** The rule's place in the Policy's tool rules, from 1: the number `haumea policy` and the dashboard show. */
    readonly number: number;
    /** The rule's name pattern, such as `builds_*`. */
    readonly pattern: string;
    readonly tier: string;
    /** The argument patterns of the rule. Absent: the rule decides every call. */
    readonly when?: Readonly<Record<string, string>>;
}

/** How the Policy decides a call of one tool. */
export interface Decided {
    /** The tier of the first rule that names the tool, or nothing when no rule does. */
    readonly tier?: string;
    /** The same in words: the tier of each rule that can decide, and what happens when none does. */
    readonly policy: string;
    /** The rules that can decide, up to the first one without argument patterns: a later rule never decides. */
    readonly rules: ReadonlyArray<DecidingRule>;
    /** No rule decides every call: a call that fits no rule's arguments does not run. */
    readonly open: boolean;
}

/** How the rules of the Policy decide a call of one tool: the rules that name it, in their order. */
export const decided = (policy: PolicyConfig, tool: string): Decided => {
    const named = policy.tools.flatMap((rule, index) =>
        globMatches(rule.tool, tool) ? [{ rule, number: index + 1 }] : []
    );

    // The rules up to the first one without arguments: a later rule never decides.
    const end = named.findIndex(({ rule }) => rule.args === undefined);
    const deciding = end === -1 ? named : named.slice(0, end + 1);

    const rules = deciding.map(({ rule, number }): DecidingRule =>
        rule.args === undefined
            ? { number, pattern: rule.tool, tier: rule.tier }
            : { number, pattern: rule.tool, tier: rule.tier, when: rule.args }
    );

    if (rules.length === 0) return { policy: NO_RULE, rules, open: true };

    const parts = rules.map((rule) =>
        rule.when === undefined
            ? `${rule.tier} (rule ${rule.number})`
            : `${rule.tier} when its arguments fit ${JSON.stringify(rule.when)} (rule ${rule.number})`
    );

    return {
        tier: rules[0]?.tier ?? "",
        policy: `${parts.join(", else ")}${end === -1 ? ", else no rule: the call does not run" : ""}`,
        rules,
        open: end === -1,
    };
};

/** One tool with everything a person reads about it. */
export interface ToolFacts extends Decided {
    readonly name: string;
    readonly description: string;
    readonly arguments: ReadonlyArray<Argument>;
    /** A line to type in Ask with the offline model, or in `haumea ask --offline`. */
    readonly example: string;
}

/** The facts of one tool under a Policy. */
export const toolFacts = (
    tool: AgentTool,
    policy: PolicyConfig
): ToolFacts => ({
    name: tool.name,
    ...decided(policy, tool.name),
    description: tool.description.trim(),
    arguments: argumentsOf(tool.parameters),
    example: `call ${tool.name} ${JSON.stringify(exampleArguments(tool.parameters))}`,
});

/**
 * Where each tool of a list comes from. A plugin's tool keeps the name the plugin gave it; a tool server's tool
 * has the server's name and an underscore before its own. The longest server name wins, so `builds_ci_run` is of
 * the server `builds_ci` when the config has both.
 */
export const originOf = (
    tool: string,
    servers: ReadonlyArray<string>,
    plugins: ReadonlyMap<string, string>
): ToolOrigin | undefined => {
    const plugin = plugins.get(tool);

    if (plugin !== undefined) return { kind: "plugin", name: plugin };

    const server = servers
        .filter((name) => tool.startsWith(`${name}_`))
        .toSorted((left, right) => right.length - left.length)[0];

    return server === undefined ? undefined : { kind: "server", name: server };
};
