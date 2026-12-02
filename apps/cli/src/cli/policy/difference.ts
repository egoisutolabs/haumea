// The difference between two Policies, as the lines a person reads before one replaces the other.
import type { PolicyConfig } from "@haumea/core/core/policy/config.ts";

/** `+ a, - b, ~ c` for the entries of two lists by their key. */
const changes = <Entry>(
    before: ReadonlyArray<Entry>,
    after: ReadonlyArray<Entry>,
    key: (entry: Entry) => string
): ReadonlyArray<string> => {
    const was = new Map(before.map((entry) => [key(entry), entry]));
    const is = new Map(after.map((entry) => [key(entry), entry]));

    return [
        ...[...is.keys()].flatMap((id) => {
            if (!was.has(id)) return [`+ ${id}`];

            return JSON.stringify(was.get(id)) === JSON.stringify(is.get(id))
                ? []
                : [`~ ${id}`];
        }),
        ...[...was.keys()].flatMap((id) => (is.has(id) ? [] : [`- ${id}`])),
    ];
};

const line = (name: string, found: ReadonlyArray<string>) =>
    found.length === 0 ? [] : [`  ${name}: ${found.join(", ")}`];

/**
 * What `after` changes of `before`, one line for each part: `+` is added, `-` is removed, `~` is changed. No line
 * when the two are the same.
 */
export const policyDifference = (
    before: PolicyConfig,
    after: PolicyConfig
): ReadonlyArray<string> => {
    const sources = [
        ...new Set([
            ...Object.keys(before.sources),
            ...Object.keys(after.sources),
        ]),
    ];

    const empty = { allowed: [], bots: [], admission: {} };

    const toolKey = (rule: PolicyConfig["tools"][number]) =>
        `\`${rule.tool}\` ${rule.tier}${rule.args === undefined ? "" : ` ${JSON.stringify(rule.args)}`}`;

    const tools = changes(before.tools, after.tools, toolKey);

    return [
        ...(before.mode === after.mode
            ? []
            : [`  mode: ${before.mode} → ${after.mode}`]),
        ...line(
            "rules",
            changes(before.rules, after.rules, (rule) => rule.id)
        ),
        ...sources.flatMap((id) => {
            const was = before.sources[id] ?? empty;
            const is = after.sources[id] ?? empty;

            return [
                ...line(
                    `allowed on ${id}`,
                    changes(was.allowed, is.allowed, (one) => one.id)
                ),
                ...line(
                    `bots of ${id}`,
                    changes(was.bots, is.bots, (one) => one.id)
                ),
                ...line(
                    `admission rows of ${id}`,
                    changes(
                        Object.entries(was.admission),
                        Object.entries(is.admission),
                        ([row]) => row
                    )
                ),
            ];
        }),
        ...line("tool rules", tools),
        // The first match wins, so the same rules in another order are another Policy.
        ...(tools.length === 0 &&
        JSON.stringify(before.tools) !== JSON.stringify(after.tools)
            ? ["  tool rules: the same rules in another order"]
            : []),
    ];
};
