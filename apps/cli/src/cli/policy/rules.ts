// `haumea policy rule`: the work rules of the Policy, which say what haumea may start without a person. A rule is
// checked with the Policy's own schema before it is stored, and stored where the Policy is: the config file before
// the first start, a new revision after it.
import {
    configMistakes,
    mistakesText,
} from "@haumea/core/app/config/explain.ts";
import {
    type PolicyConfig,
    Rule,
    When,
} from "@haumea/core/core/policy/config.ts";
import { Effect, Schema } from "effect";
import { parse, Problem, type Context } from "../context.ts";
import { Fields } from "../setup-file.ts";
import { usageProblem } from "../usage.ts";
import { changePolicy, policyOf } from "./place.ts";

const ADD = "haumea policy rule add <id> --when source=<source>";

/** A rule's `when` as the command line takes it: `source=ci signal=failing meta.branch=main`. */
export const whenText = (when: When | undefined): string => {
    if (when === undefined) return "any event (the assessor decides)";

    const one = (value: string | ReadonlyArray<string>) =>
        typeof value === "string" ? value : value.join(",");

    return [
        ...(when.source === undefined ? [] : [`source=${one(when.source)}`]),
        ...(when.row === undefined ? [] : [`row=${one(when.row)}`]),
        ...(when.signal === undefined ? [] : [`signal=${when.signal}`]),
        ...Object.entries(when.meta ?? {}).map(
            ([key, value]) => `meta.${key}=${value}`
        ),
    ].join(" ");
};

/** The line of `haumea policy` for the work rules. */
export const workRulesLine = (policy: PolicyConfig): string =>
    policy.rules.length === 0
        ? `rules: none, so haumea starts no work by itself. Add one: ${ADD}`
        : `rules: ${policy.rules.map((rule) => `${rule.id}${rule.enabled ? "" : " (off)"}`).join(", ")} (haumea policy rule list shows each)`;

/** Decode a value with a schema of the Policy. A value that does not fit is a Problem with one line a mistake. */
const checked = <A>(
    schema: Schema.Codec<A, unknown>,
    value: Schema.Json,
    name: string
): A => {
    try {
        return Schema.decodeUnknownSync(schema, {
            onExcessProperty: "error",
            errors: "all",
        })(value);
    } catch (error) {
        if (!Schema.isSchemaError(error)) throw error;

        throw new Problem(
            mistakesText(
                `The ${name}`,
                configMistakes(error.issue, undefined, [], {
                    name: `the ${name}`,
                    part: "field",
                })
            ),
            { cause: error }
        );
    }
};

const CONDITIONS = "source, row, signal or meta.<key>";

/** A list of values with commas is a list; one value is itself. */
const oneOrMore = (text: string): string | ReadonlyArray<string> =>
    text.includes(",") ? text.split(",").map((part) => part.trim()) : text;

/** `key=value` words as a `when`. A key that is no condition is a Problem that names the conditions. */
const whenOfPairs = (texts: ReadonlyArray<string>): Fields => {
    const when: Record<string, Schema.Json> = {};
    const meta: Record<string, string> = {};

    for (const text of texts) {
        const at = text.indexOf("=");
        const key = at < 1 ? text : text.slice(0, at);
        const value = at < 1 ? "" : text.slice(at + 1);

        if (at < 1 || value === "")
            throw new Problem(
                `\`${text}\` is not a condition: write key=value, such as source=ci. The conditions of \`when\`: ${CONDITIONS}.`
            );

        if (key.startsWith("meta.") && key.length > 5)
            meta[key.slice(5)] = value;
        else if (key === "source" || key === "row")
            when[key] = oneOrMore(value);
        else if (key === "signal") when[key] = value;
        else
            throw new Problem(
                `\`${key}\` is not a condition of \`when\`: ${CONDITIONS}.`
            );
    }

    return Object.keys(meta).length === 0 ? when : { ...when, meta };
};

/** The `when` a person gave: a JSON object, or `key=value` words. Nothing when none was given. */
export const whenOf = (texts: ReadonlyArray<string>): When | undefined => {
    if (texts.length === 0) return undefined;

    const [first = ""] = texts;

    if (!first.trimStart().startsWith("{"))
        return checked(When, whenOfPairs(texts), "`when`");

    if (texts.length > 1)
        throw new Problem(
            "Give `--when` one JSON object, or key=value words, not both."
        );

    try {
        return checked(
            When,
            Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(first),
            "`when`"
        );
    } catch (error) {
        if (error instanceof Problem) throw error;

        throw new Problem(
            `The value of \`--when\` is not JSON: ${first}. Write it as '{"source": "ci"}', or as words: --when source=ci`,
            { cause: error }
        );
    }
};

const found = (policy: PolicyConfig, id: string) => {
    const rule = policy.rules.find((each) => each.id === id);

    if (rule === undefined)
        throw new Problem(
            policy.rules.length === 0
                ? `No rule ${id}: the Policy has no work rule. Add one: ${ADD}`
                : `No rule ${id}. The rules: ${policy.rules.map((each) => each.id).join(", ")}.`
        );

    return rule;
};

const listed = (
    policy: PolicyConfig,
    revision: number | undefined,
    where: string
): string => {
    if (policy.rules.length === 0)
        return `No work rule, so haumea starts no work by itself (the Policy${revision === undefined ? "" : ` revision ${revision}`} in ${where}).\nAdd one: ${ADD} --instruction '<what the agent does>'`;

    const width = Math.max(...policy.rules.map((rule) => rule.id.length));

    return [
        `Work rules of the Policy${revision === undefined ? "" : ` revision ${revision}`}, in ${where} (mode ${policy.mode}):`,
        ...policy.rules.map(
            (rule) =>
                `  ${rule.id.padEnd(width)}  ${rule.enabled ? "on " : "off"}  when ${whenText(rule.when)}  "${rule.name}"`
        ),
        ...modeNote(policy),
        "What the rules decide for one event: haumea policy rule test <source> '<event json>'",
    ].join("\n");
};

/** In a mode other than `auto` an enabled rule starts nothing: say so, with the command. */
const modeNote = (policy: PolicyConfig): ReadonlyArray<string> =>
    policy.mode === "auto" || !policy.rules.some((rule) => rule.enabled)
        ? []
        : [
              policy.mode === "observe"
                  ? "Note: the mode is observe, so a rule starts no work: haumea records what it would start. To let the rules start work: haumea policy mode auto"
                  : "Note: the mode is off, so haumea does not act on events by itself. To record what the rules would start: haumea policy mode observe; to let them start work: haumea policy mode auto",
          ];

const shown = (rule: Rule): string =>
    [
        `${rule.id}: ${rule.name}`,
        `  ${rule.enabled ? "on" : `off (haumea policy rule enable ${rule.id})`}`,
        `  when: ${whenText(rule.when)}`,
        `  instruction: ${rule.instruction}`,
        ...(rule.tools === undefined
            ? []
            : [
                  `  tools without a question (auto tier): ${rule.tools.join(", ")}`,
              ]),
    ].join("\n");

/** The rule that `add` describes. `conditions` are the `key=value` words and the values of `--when`. */
const ruleOf = (
    id: string,
    options: ReadonlyMap<string, ReadonlyArray<string>>,
    conditions: ReadonlyArray<string>
): Rule => {
    const text = (name: string) => options.get(name)?.at(-1)?.trim() ?? "";

    if (!/^[a-z0-9_-]{1,80}$/.test(id))
        throw new Problem(
            `"${id}" cannot be the id of a rule: an id is lower-case letters, digits, \`_\` and \`-\`, at most 80, such as failed-build.`
        );

    const when = whenOf(conditions);

    const tools = (options.get("tools") ?? []).flatMap((value) =>
        value.split(",").filter((glob) => glob !== "")
    );

    const plain = {
        id,
        name: text("title") || id,
        enabled: !options.has("disabled"),
        // The assessor and the agent read the instruction: without one the rule says nothing to either.
        instruction:
            text("instruction") ||
            `An event that the rule ${id} matches. Find what happened and report it.`,
    };

    const conditioned = when === undefined ? plain : { ...plain, when };

    return checked(
        Rule,
        tools.length === 0 ? conditioned : { ...conditioned, tools },
        "rule"
    );
};

/** The words of a flag that the parser took for its value: `--disabled source=ci` means both. */
const flagValues = (
    options: ReadonlyMap<string, ReadonlyArray<string>>,
    flag: string
): ReadonlyArray<string> =>
    (options.get(flag) ?? []).filter((value) => value !== "");

/** Show the work rules, or change them where the Policy is. */
export const workRule = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const { options, rest } = parse(words);
    const [verb = "list", id, ...more] = rest;

    const change = (
        to: (policy: PolicyConfig) => PolicyConfig,
        what: (before: PolicyConfig, after: PolicyConfig) => string
    ) =>
        Effect.runPromise(changePolicy(context, to, what)).then((changed) =>
            context.say(changed.saved)
        );

    if (verb === "list" && id === undefined)
        return context.say(
            await Effect.runPromise(
                Effect.map(policyOf(context), ({ policy, revision, where }) =>
                    listed(policy, revision, where)
                )
            )
        );

    if (id === undefined) throw usageProblem(["policy", "rule", ...rest]);

    if (verb === "show" && more.length === 0)
        return context.say(
            shown(
                found((await Effect.runPromise(policyOf(context))).policy, id)
            )
        );

    if (verb === "add") {
        const rule = ruleOf(id, options, [
            ...(options.get("when") ?? []),
            ...flagValues(options, "disabled"),
            ...more,
        ]);

        return change(
            (policy) => {
                if (policy.rules.some((each) => each.id === id))
                    throw new Problem(
                        `There is a rule ${id} already. Remove it first: haumea policy rule remove ${id}, or turn it on or off: haumea policy rule enable|disable ${id}`
                    );

                return { ...policy, rules: [...policy.rules, rule] };
            },
            (_before, after) =>
                [
                    `added the rule ${id} (${rule.enabled ? "on" : "off"}): when ${whenText(rule.when)}.`,
                    ...(options.has("instruction")
                        ? []
                        : [
                              `It has a general instruction; say what the agent does with --instruction '<text>' (remove the rule first).`,
                          ]),
                    ...modeNote(after),
                ].join("\n")
        );
    }

    if ((verb === "enable" || verb === "disable") && more.length === 0) {
        const enabled = verb === "enable";

        return change(
            (policy) => ({
                ...policy,
                rules: policy.rules.map((each) =>
                    each === found(policy, id) ? { ...each, enabled } : each
                ),
            }),
            (before, after) =>
                [
                    found(before, id).enabled === enabled
                        ? `the rule ${id} was ${enabled ? "on" : "off"} already.`
                        : `the rule ${id} is now ${enabled ? "on" : "off"} (it was ${enabled ? "off" : "on"}).`,
                    ...(enabled ? modeNote(after) : []),
                ].join("\n")
        );
    }

    if (verb === "remove" && more.length === 0)
        return change(
            (policy) => ({
                ...policy,
                rules: policy.rules.filter(
                    (each) => each !== found(policy, id)
                ),
            }),
            () => `removed the rule ${id}. No new work starts under it.`
        );

    throw usageProblem(["policy", "rule", ...rest]);
};
