// `haumea policy`: who haumea obeys, what its tools may do, and whether it starts work by itself.
import { Effect } from "effect";
import {
    AcceptMode,
    ToolTier,
    type PolicyConfig,
} from "@haumea/core/core/policy/config.ts";
import { Schema } from "effect";
import { Problem, type Context } from "./context.ts";
import { changePolicy, policyOf } from "./policy-home.ts";

const EMPTY = { allowed: [], bots: [], admission: {} };

/** `policy` with the person on the allowed list of the Source. */
export const allowing = (
    policy: PolicyConfig,
    source: string,
    person: { readonly id: string; readonly name?: string }
): PolicyConfig => {
    const part = policy.sources[source] ?? EMPTY;

    return {
        ...policy,
        sources: {
            ...policy.sources,
            [source]: {
                ...part,
                allowed: [
                    ...part.allowed.filter((listed) => listed.id !== person.id),
                    person,
                ],
            },
        },
    };
};

/**
 * `policy` with a tool rule for the pattern, in place of an earlier rule of the same pattern without arguments.
 * The first match wins, so a `deny` goes to the top and every other tier to the end.
 */
export const ruling = (
    policy: PolicyConfig,
    tool: string,
    tier: ToolTier
): PolicyConfig => {
    const others = policy.tools.filter(
        (rule) => rule.tool !== tool || rule.args !== undefined
    );

    return {
        ...policy,
        tools:
            tier === "deny"
                ? [{ tool, tier }, ...others]
                : [...others, { tool, tier }],
    };
};

const show = (context: Context) =>
    Effect.map(policyOf(context), ({ policy, where, revision }) =>
        [
            `Policy${revision === undefined ? "" : ` revision ${revision}`}, in ${where}`,
            `mode: ${policy.mode}`,
            ...Object.entries(policy.sources).map(
                ([id, part]) =>
                    `allowed on ${id}: ${part.allowed.map((listed) => listed.name ?? listed.id).join(", ") || "nobody"}`
            ),
            `rules: ${policy.rules.map((rule) => `${rule.id}${rule.enabled ? "" : " (off)"}`).join(", ") || "none"}`,
            "tool rules, the first match wins:",
            ...policy.tools.map(
                (rule) =>
                    `  ${rule.tier.padEnd(8)} ${rule.tool}${rule.args === undefined ? "" : ` ${JSON.stringify(rule.args)}`}`
            ),
        ].join("\n")
    );

const USAGE = [
    "Usage:",
    "  haumea policy                              show it",
    "  haumea policy allow <source> <id> [name]   let a person ask for work on a Source",
    "  haumea policy tool <pattern> <tier>        read | auto | confirm | deny",
    "  haumea policy mode <mode>                  off | observe | auto",
].join("\n");

export const policy = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const [verb, first, second, ...more] = words;

    const done = (change: (policy: PolicyConfig) => PolicyConfig) =>
        Effect.runPromise(changePolicy(context, change)).then(context.say);

    if (verb === undefined)
        return Effect.runPromise(show(context)).then(context.say);

    if (verb === "allow" && first !== undefined && second !== undefined)
        return done((current) =>
            allowing(
                current,
                first,
                more.length > 0
                    ? { id: second, name: more.join(" ") }
                    : { id: second }
            )
        );

    if (verb === "tool" && first !== undefined && Schema.is(ToolTier)(second))
        return done((current) => ruling(current, first, second));

    if (verb === "mode" && Schema.is(AcceptMode)(first))
        return done((current) => ({ ...current, mode: first }));

    throw new Problem(USAGE);
};
