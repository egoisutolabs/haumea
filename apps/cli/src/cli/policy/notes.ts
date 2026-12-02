// The notes of `haumea policy` about tool rules that do nothing: a rule that an earlier rule shadows, and a rule
// whose pattern fits the name of no tool this setup can have. A note never stops a change: the rule is stored.
import { outreachToolName } from "@haumea/core/core/models/destination.ts";
import type { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { globMatches } from "@haumea/core/core/policy/tools.ts";
import { Predicate } from "effect";
import { setupOf, type Context } from "../context.ts";
import { setupPlugins } from "../plugin/load.ts";
import { listAt, type Fields } from "../setup-file.ts";

/** The names tools of this setup can have: whole names, and the starts of the names of each tool server's tools. */
export interface ToolNames {
    /** The tools of the plugins and the messages to the destinations, by their whole name. */
    readonly exact: ReadonlyArray<string>;
    /** `<server>_`: every tool of a tool server starts with the name of its server. */
    readonly starts: ReadonlyArray<string>;
    /**
     * The plugins whose tools are not known: each has settings that do not resolve yet, so it was not built. With
     * one of them, no rule is said to match nothing: the tool it names may be theirs.
     */
    readonly unknown: ReadonlyArray<string>;
}

const textsAt = (
    entries: ReadonlyArray<Fields>,
    key: string
): ReadonlyArray<string> =>
    entries.flatMap((entry) => {
        const text = entry[key];

        return Predicate.isString(text) ? [text] : [];
    });

/** The names the tools of this setup can have, read without a connection to any tool server. */
export const toolNamesOf = async (context: Context): Promise<ToolNames> => {
    const setup = setupOf(context);
    // A plugin with settings makes its tools with them: it is built here, as `haumea tools` builds it.
    const plugins = await setupPlugins(context).catch(() => []);

    return {
        exact: [
            ...plugins.flatMap((plugin) =>
                plugin.tools.map((tool) => tool.name)
            ),
            ...textsAt(listAt(setup, "destinations"), "id").map(
                outreachToolName
            ),
        ],
        starts: textsAt(listAt(setup, "mcp"), "name").map((name) => `${name}_`),
        unknown: plugins
            .filter((plugin) => plugin.settingsPending)
            .map((plugin) => plugin.name),
    };
};

/** Whether a glob can match some text that starts with `start`. */
const reaches = (pattern: string, start: string): boolean => {
    const star = pattern.indexOf("*");

    if (star === -1)
        return pattern.startsWith(start) && pattern.length > start.length;

    const head = pattern.slice(0, star);

    return head.startsWith(start) || start.startsWith(head);
};

/** Whether a pattern can match the name of a tool this setup can have. */
const canMatch = (pattern: string, names: ToolNames): boolean =>
    names.exact.some((name) => globMatches(pattern, name)) ||
    names.starts.some((start) => reaches(pattern, start));

/**
 * The earlier rule that takes every call a later rule could match: it has no arguments, and its pattern covers
 * the later pattern. A `*` of the later pattern is covered only by a `*` of the earlier one.
 */
const shadowing = (
    tools: PolicyConfig["tools"],
    index: number
): number | undefined => {
    const rule = tools[index];

    const found = tools.findIndex(
        (earlier, at) =>
            at < index &&
            rule !== undefined &&
            earlier.args === undefined &&
            globMatches(earlier.tool, rule.tool)
    );

    return found === -1 ? undefined : found;
};

/** One note for each tool rule of the Policy that does nothing, by the number `haumea policy` shows. */
export const ruleNotes = (
    policy: PolicyConfig,
    names?: ToolNames
): ReadonlyArray<string> =>
    policy.tools.flatMap((rule, index) => {
        const earlier = shadowing(policy.tools, index);
        const above = earlier === undefined ? undefined : policy.tools[earlier];

        if (earlier !== undefined && above !== undefined)
            return [
                `Note: rule ${index + 1} (\`${rule.tool}\` ${rule.tier}) never decides: rule ${earlier + 1} (\`${above.tool}\` ${above.tier}) is before it and matches every tool it names, and the first match wins.${above.tier === "deny" ? "" : ` To let it decide, put the wider rule after it: haumea policy tool '${above.tool}' --remove, then haumea policy tool '${above.tool}' ${above.tier}`}`,
            ];

        if (
            names !== undefined &&
            names.unknown.length === 0 &&
            !canMatch(rule.tool, names)
        )
            return [
                `Note: rule ${index + 1} (\`${rule.tool}\` ${rule.tier}) matches no tool this setup can have. ${availableText(names)} \`haumea tools\` lists the tools.`,
            ];

        return [];
    });

const availableText = (names: ToolNames): string => {
    const servers = names.starts.map((start) => `${start}…`);
    const all = [...servers, ...names.exact];

    return all.length === 0
        ? "It has no tool server and no plugin tool yet."
        : `Its tools are named: ${all.slice(0, 12).join(", ")}${all.length > 12 ? ` and ${all.length - 12} more` : ""}.`;
};
