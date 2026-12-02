// `haumea policy`: who haumea obeys, what its tools may do, and whether it starts work by itself. The Policy is in
// the durable state once haumea has started on it (the newest revision holds, and a save takes effect at once),
// and in the config file before that.
import {
    type PolicyConfig,
    AcceptMode,
    ToolTier,
} from "@haumea/core/core/policy/config.ts";
import { Effect, Schema } from "effect";
import { parse, paths, Problem, type Context } from "./context.ts";
import { ruleNotes, toolNamesOf, type ToolNames } from "./policy/notes.ts";
import { changePolicy, editedText, policyOf } from "./policy/place.ts";
import { workRule, workRulesLine } from "./policy/rules.ts";
import { sampleCommand } from "./policy/sample.ts";
import { exportPolicy, importPolicy } from "./policy/transfer.ts";
import { namesNoSender, sendersOf } from "./source/kinds.ts";
import { usageProblem } from "./usage.ts";

export { editedText, policyOf, savePolicyRevision } from "./policy/place.ts";

const EMPTY = { allowed: [], bots: [], admission: {} };

/** The two lists of a Source's part of the Policy: the people who may ask, and the machine senders. */
type ListName = "allowed" | "bots";

/** One entry of a list: a person or a machine sender, by the id its Source gives it. */
interface Entry {
    readonly id: string;
    readonly name?: string;
}

/** `policy` with the entry on one list of the Source, in place of an earlier entry with the same id. */
const listing = (
    policy: PolicyConfig,
    source: string,
    list: ListName,
    entry: Entry
): PolicyConfig => {
    const part = policy.sources[source] ?? EMPTY;

    return {
        ...policy,
        sources: {
            ...policy.sources,
            [source]: {
                ...part,
                [list]: [
                    ...part[list].filter((listed) => listed.id !== entry.id),
                    entry,
                ],
            },
        },
    };
};

/** `policy` without the id on one list of the Source. Not on the list is a Problem that names the list. */
const unlisting = (
    policy: PolicyConfig,
    source: string,
    list: ListName,
    id: string
): PolicyConfig => {
    const part = policy.sources[source];

    if (part === undefined)
        throw new Problem(
            `The Policy has no part for a Source ${source}. Its Sources: ${Object.keys(policy.sources).join(", ") || "none"}.`
        );

    if (!part[list].some((listed) => listed.id === id))
        throw new Problem(
            list === "allowed"
                ? `${id} is not allowed on ${source}. Allowed there: ${part.allowed.map((listed) => listed.id).join(", ") || "nobody"}.`
                : `${id} is not a bot of ${source}. Its bots: ${part.bots.map((listed) => listed.id).join(", ") || "none"}.`
        );

    return {
        ...policy,
        sources: {
            ...policy.sources,
            [source]: {
                ...part,
                [list]: part[list].filter((listed) => listed.id !== id),
            },
        },
    };
};

/** `policy` with the person on the allowed list of the Source. */
export const allowing = (
    policy: PolicyConfig,
    source: string,
    person: Entry
): PolicyConfig => listing(policy, source, "allowed", person);

/** `policy` without the person on the allowed list of the Source. Not on the list is a Problem that names the list. */
export const disallowing = (
    policy: PolicyConfig,
    source: string,
    id: string
): PolicyConfig => unlisting(policy, source, "allowed", id);

/** `policy` with the machine sender on the bots list of the Source: its events count as events without a person. */
export const botting = (
    policy: PolicyConfig,
    source: string,
    bot: Entry
): PolicyConfig => listing(policy, source, "bots", bot);

/** `policy` without the machine sender on the bots list of the Source. Not on the list is a Problem that names it. */
export const unbotting = (
    policy: PolicyConfig,
    source: string,
    id: string
): PolicyConfig => unlisting(policy, source, "bots", id);

const names = (listed: ReadonlyArray<Entry>, none: string): string =>
    listed
        .map((entry) =>
            entry.name === undefined ? entry.id : `${entry.name} (${entry.id})`
        )
        .join(", ") || none;

/**
 * `policy` with a tool rule for the pattern, in place of an earlier rule of the same pattern without arguments.
 * The first match wins, so a `deny` goes to the top. A rule whose tier changes to another one keeps its place:
 * its place says which calls it decides, and a change of the tier must not change that. A new rule goes to the end.
 */
export const ruling = (
    policy: PolicyConfig,
    tool: string,
    tier: ToolTier
): PolicyConfig => {
    const plain = (rule: PolicyConfig["tools"][number]) =>
        rule.tool === tool && rule.args === undefined;

    const others = policy.tools.filter((rule) => !plain(rule));

    if (tier === "deny")
        return { ...policy, tools: [{ tool, tier }, ...others] };

    return {
        ...policy,
        tools: policy.tools.some(plain)
            ? policy.tools.flatMap((rule, index) => {
                  if (!plain(rule)) return [rule];

                  // One rule of a pattern: a second one, which a person wrote into the file, goes.
                  return policy.tools.findIndex(plain) === index
                      ? [{ tool, tier }]
                      : [];
              })
            : [...others, { tool, tier }],
    };
};

const ruleLine = (rule: PolicyConfig["tools"][number], index: number) =>
    `  ${String(index + 1).padStart(2)}  ${rule.tier.padEnd(8)} ${rule.tool}${rule.args === undefined ? "" : ` ${JSON.stringify(rule.args)}`}`;

/**
 * `policy` without the tool rules that `named` names: the number of one rule as `haumea policy` shows it, or a
 * pattern, which removes each rule of that pattern. No such rule is a Problem that lists the rules.
 */
export const unruling = (policy: PolicyConfig, named: string): PolicyConfig => {
    const number = /^\d+$/.test(named) ? Number(named) : undefined;

    const tools = policy.tools.filter((rule, index) =>
        number === undefined ? rule.tool !== named : index + 1 !== number
    );

    if (tools.length === policy.tools.length)
        throw new Problem(
            policy.tools.length === 0
                ? "The Policy has no tool rule."
                : `No tool rule ${named}. The tool rules:\n${policy.tools.map(ruleLine).join("\n")}`
        );

    return { ...policy, tools };
};

const show = (context: Context, tools: ToolNames) =>
    Effect.map(policyOf(context), ({ policy, where, revision, edited }) =>
        [
            `Policy${revision === undefined ? "" : ` revision ${revision}`}, in ${where}`,
            ...(revision !== undefined && edited
                ? [editedText(paths(context).config, revision)]
                : []),
            `mode: ${policy.mode}`,
            ...Object.entries(policy.sources).flatMap(([id, part]) => [
                `allowed on ${id}: ${names(part.allowed, "nobody")}`,
                ...(part.bots.length === 0
                    ? []
                    : [`bots of ${id}: ${names(part.bots, "none")}`]),
            ]),
            workRulesLine(policy),
            ...(policy.tools.length === 0
                ? [
                      "tool rules: none, so haumea may call no tool. Add one: haumea policy tool <pattern> <tier>",
                  ]
                : [
                      "tool rules, the first match wins:",
                      ...policy.tools.map(ruleLine),
                      "Remove a rule with its pattern or its number: haumea policy tool <pattern> --remove",
                      ...ruleNotes(policy, tools),
                  ]),
        ].join("\n")
    );

/**
 * The note after `policy allow` for an id that the Source will never see as a person: on a Source whose senders
 * are machines, and on a Source whose people are fixed by its kind (the console has one, the operator).
 */
const allowNote = async (
    context: Context,
    source: string,
    id: string
): Promise<string> => {
    const senders = await sendersOf(context, source);

    if (senders?.machines === true)
        return `\nNote: ${source} is a ${senders.kind} Source, and its events come from machines. The allowed list is for people, so this entry changes nothing there. To admit the events of a sender, put it on the bots list: haumea policy bot ${source} ${id}`;

    if (
        senders === undefined ||
        senders.fixed.length === 0 ||
        senders.fixed.includes(id)
    )
        return "";

    return `\nNote: a ${senders.kind} Source knows ${senders.fixed.length === 1 ? "one person only, with the id" : "only the people with the ids"} ${senders.fixed.map((each) => `\`${each}\``).join(", ")}. No message comes from ${id} there, so this entry changes nothing. Take it off again: haumea policy disallow ${source} ${id}`;
};

const TIERS = "read, auto, confirm or deny";
const MODES = "off, observe or auto";

/** The rule of a pattern without arguments, as `ruling` replaces it. */
const plainRule = (policy: PolicyConfig, tool: string) =>
    policy.tools.find((rule) => rule.tool === tool && rule.args === undefined);

const ruleText = (rule: PolicyConfig["tools"][number]): string =>
    `\`${rule.tool}\` ${rule.tier}${rule.args === undefined ? "" : ` ${JSON.stringify(rule.args)}`}`;

/** What a change of one list did to one id, in a sentence. */
const listed = (
    before: PolicyConfig,
    source: string,
    list: ListName,
    id: string
): boolean =>
    (before.sources[source]?.[list] ?? []).some((entry) => entry.id === id);

/** Show the Policy, or change it where it is. */
export const policy = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const { options, rest } = parse(words);
    const [verb, first, second, ...more] = rest;

    const done = (
        change: (policy: PolicyConfig) => PolicyConfig,
        what: (before: PolicyConfig, after: PolicyConfig) => string,
        note: (after: PolicyConfig) => string = () => ""
    ) =>
        Effect.runPromise(changePolicy(context, change, what)).then((changed) =>
            context.say(`${changed.saved}${note(changed.policy)}`)
        );

    if (verb === undefined)
        return Effect.runPromise(
            show(context, await toolNamesOf(context))
        ).then(context.say);

    // `rule test` has its own words; every other `rule` sub-command changes or shows the work rules.
    if (verb === "rule" && first === "test")
        return sampleCommand(context, words.slice(words.indexOf("test") + 1));

    if (verb === "rule")
        return workRule(context, words.slice(words.indexOf("rule") + 1));

    if (verb === "import") return importPolicy(context, options.has("yes"));

    if (verb === "export") return exportPolicy(context);

    const entry = (id: string): Entry =>
        more.length > 0 ? { id, name: more.join(" ") } : { id };

    if (verb === "allow" && first !== undefined && second !== undefined) {
        return done(
            (current) => allowing(current, first, entry(second)),
            (before) =>
                listed(before, first, "allowed", second)
                    ? `${second} was on the allowed list of ${first} already; the entry is written again.`
                    : `${second} is now on the allowed list of ${first}, and may ask for work there.`,
            // The note is read before the change, so that a mistake in the config stops the command first.
            (
                (note) => () =>
                    note
            )(await allowNote(context, first, second))
        );
    }

    if (verb === "disallow" && first !== undefined && second !== undefined)
        return done(
            (current) => disallowing(current, first, second),
            () =>
                `${second} is off the allowed list of ${first}, and may no longer ask for work there.`
        );

    if (verb === "bot" && first !== undefined && second !== undefined) {
        // Read before the change, so that a mistake in the config stops the command first.
        const silent = await namesNoSender(context, first).catch(() => false);

        return done(
            (current) => botting(current, first, entry(second)),
            (before) =>
                listed(before, first, "bots", second)
                    ? `${second} was on the bots list of ${first} already; the entry is written again.`
                    : `${second} is now on the bots list of ${first}: its events are admitted as events of a machine.`,
            () =>
                silent
                    ? `\nNote: ${first} names no sender for its events (it has no \`sender\` in \`sources.${first}.settings\`), so no event comes from ${second} yet and this entry matches none. Set \`sender\` to the template of the sender's id, such as "{sender}".`
                    : ""
        );
    }

    if (verb === "unbot" && first !== undefined && second !== undefined)
        return done(
            (current) => unbotting(current, first, second),
            () =>
                `${second} is off the bots list of ${first}: its events are no longer admitted.`
        );

    // `--remove` may stand before the pattern: the pattern is its value then.
    const removed = first ?? options.get("remove")?.[0] ?? "";

    if (verb === "tool" && options.has("remove") && removed !== "")
        return done(
            (current) => unruling(current, removed),
            (before, after) =>
                `removed the tool rule ${before.tools
                    .flatMap((rule) =>
                        after.tools.includes(rule) ? [] : [ruleText(rule)]
                    )
                    .join(", ")}.`
        );

    if (verb === "tool" && first !== undefined && second !== undefined) {
        if (!Schema.is(ToolTier)(second))
            throw usageProblem(
                ["policy", "tool"],
                `"${second}" is not a tier: ${TIERS}.`
            );

        const names = await toolNamesOf(context);

        return done(
            (current) => ruling(current, first, second),
            (before, after) => {
                const earlier = plainRule(before, first);

                const place = after.tools.findIndex(
                    (rule) => rule.tool === first && rule.args === undefined
                );

                const change =
                    earlier === undefined
                        ? `added the tool rule \`${first}\` ${second}.`
                        : `the tool rule \`${first}\` is now ${second} (it was ${earlier.tier}).${second === "deny" ? "" : ` It keeps its place: rule ${place + 1} of ${after.tools.length}.`}`;

                return second === "deny"
                    ? `${change} A deny rule goes to the top of the list: the first match wins, so it holds against every rule after it.`
                    : change;
            },
            (after) => {
                const note = ruleNotes(after, names).find((line) =>
                    line.includes(`(\`${first}\` ${second})`)
                );

                return note === undefined ? "" : `\n${note}`;
            }
        );
    }

    if (verb === "mode" && first !== undefined && second === undefined) {
        if (!Schema.is(AcceptMode)(first))
            throw usageProblem(
                ["policy", "mode"],
                `"${first}" is not a mode: ${MODES}.`
            );

        return done(
            (current) => ({ ...current, mode: first }),
            (before) =>
                before.mode === first
                    ? `the mode was ${first} already.`
                    : `the mode is now ${first} (it was ${before.mode}).`
        );
    }

    throw usageProblem(["policy", ...rest]);
};
