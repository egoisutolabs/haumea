// The Policy as the editor changes it: what differs between two Policies in words, and the small text forms of a
// listed person and of a tool rule's argument patterns.
import type { Listed, PolicyConfig, SourcePolicy } from "@/lib/api";

const same = <T>(left: T, right: T): boolean =>
    JSON.stringify(left) === JSON.stringify(right);

const names = (list: Listed[]): string =>
    list.map((entry) => entry.name ?? entry.id).join(", ");

const listChanges = (
    label: string,
    before: Listed[],
    after: Listed[]
): string[] => {
    const added = after.filter(
        (entry) => !before.some((old) => old.id === entry.id)
    );

    const removed = before.filter(
        (entry) => !after.some((now) => now.id === entry.id)
    );

    return [
        added.length > 0 ? `${label}: added ${names(added)}` : "",
        removed.length > 0 ? `${label}: removed ${names(removed)}` : "",
    ].filter((line) => line !== "");
};

const EMPTY: SourcePolicy = { allowed: [], bots: [], admission: {} };

/** What a save of `after` over `before` changes, one line for each thing, for a person to confirm. */
export const changes = (
    before: PolicyConfig,
    after: PolicyConfig
): string[] => {
    const lines: string[] = [];

    if (before.mode !== after.mode)
        lines.push(`Accept mode: ${before.mode} to ${after.mode}`);

    for (const rule of after.rules) {
        const old = before.rules.find((entry) => entry.id === rule.id);

        if (old === undefined) lines.push(`Rule ${rule.id}: added`);
        else if (old.enabled !== rule.enabled)
            lines.push(
                `Rule ${rule.id}: turned ${rule.enabled ? "on" : "off"}`
            );
        else if (!same(old, rule)) lines.push(`Rule ${rule.id}: changed`);
    }

    for (const rule of before.rules)
        if (!after.rules.some((entry) => entry.id === rule.id))
            lines.push(`Rule ${rule.id}: removed`);

    const ids = new Set([
        ...Object.keys(before.sources),
        ...Object.keys(after.sources),
    ]);

    for (const id of ids) {
        const old = before.sources[id];
        const now = after.sources[id];

        if (old === undefined) lines.push(`Source ${id}: added to the Policy`);

        if (now === undefined)
            lines.push(
                `Source ${id}: removed from the Policy (its messages are ignored)`
            );

        lines.push(
            ...listChanges(
                `${id}, allowed people`,
                (old ?? EMPTY).allowed,
                (now ?? EMPTY).allowed
            ),
            ...listChanges(
                `${id}, bots`,
                (old ?? EMPTY).bots,
                (now ?? EMPTY).bots
            )
        );

        if (!same((old ?? EMPTY).admission, (now ?? EMPTY).admission))
            lines.push(`${id}: the admission table changed`);
    }

    if (!same(before.tools, after.tools))
        lines.push(
            `Tool rules: ${before.tools.length} before, ${after.tools.length} now, or their order or tiers changed`
        );

    return lines;
};

/** `id` or `id | name`, as a person types one listed person or bot. */
export const listedOf = (text: string): Listed | undefined => {
    const [id = "", name = ""] = text.split("|").map((part) => part.trim());

    if (id === "") return undefined;

    return name === "" ? { id } : { id, name };
};

/** A tool rule's argument patterns as text: `job=*-staging, branch=main`. */
export const argsText = (args: Record<string, string> | undefined): string =>
    Object.entries(args ?? {})
        .map(([key, value]) => `${key}=${value}`)
        .join(", ");

/**
 * The argument patterns of a text: none for an empty text, and `invalid` when a part of it is not `name=pattern`.
 * A text with a mistake must not read as "any arguments": that would let a rule match more calls than the person
 * meant.
 */
export const argsOf = (
    text: string
): Record<string, string> | undefined | "invalid" => {
    if (text.trim() === "") return undefined;

    const pairs = text.split(",").map((part) => {
        const [key = "", ...rest] = part.split("=");
        const value = rest.join("=").trim();

        return key.trim() === "" || value === ""
            ? undefined
            : ([key.trim(), value] as const);
    });

    const good = pairs.filter((pair) => pair !== undefined);

    return good.length === pairs.length ? Object.fromEntries(good) : "invalid";
};
