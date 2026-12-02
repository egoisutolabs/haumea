// Owns what differs between the tool rules of two Policies, as sentences: a rule that is new or gone, one whose
// pattern, conditions or tier changed, and one that moved, with the rules it is now tried before or after. The
// order is part of the Policy, so a move is a change of its own.
import type { ToolRule } from "../../core/policy/config.ts";
import { change, code, type PolicyChange } from "./change.ts";
import { globCovers, globsMeet, shadows } from "./coverage.ts";
import { TIER_REACH, tierName } from "./terms.ts";

const same = <T>(left: T, right: T): boolean =>
    JSON.stringify(left) === JSON.stringify(right);

const conditions = (rule: ToolRule): string =>
    Object.entries(rule.args ?? {})
        .map(([name, pattern]) => `${name}=${pattern}`)
        .join(", ");

/** A tool rule as a person names it: its pattern, and its argument conditions when it has some. */
export const ruleLabel = (rule: ToolRule): string =>
    rule.tool === ""
        ? "without a tool name"
        : rule.args === undefined || Object.keys(rule.args).length === 0
          ? code(rule.tool)
          : `${code(rule.tool)} when ${code(conditions(rule))}`;

const keyOf = (rule: ToolRule): string =>
    JSON.stringify([rule.tool, Object.entries(rule.args ?? {}).sort()]);

/** One rule of the old list with the rule of the new list that is the same one, by place in each list. */
interface Pair {
    readonly from: number;
    readonly to: number;
}

/**
 * The rules that are in both lists: first each with the same pattern and conditions, then, among the rest, each
 * with the same pattern (its conditions changed), then one that stands alone at the same place (its pattern changed).
 */
const paired = (
    before: ReadonlyArray<ToolRule>,
    after: ReadonlyArray<ToolRule>
): Pair[] => {
    const pairs: Pair[] = [];
    const taken = new Set<number>();

    const match = (
        same: (
            old: ToolRule,
            now: ToolRule,
            from: number,
            to: number
        ) => boolean
    ) => {
        before.forEach((old, from) => {
            if (pairs.some((pair) => pair.from === from)) return;

            const to = after.findIndex(
                (now, at) => !taken.has(at) && same(old, now, from, at)
            );

            if (to === -1) return;

            taken.add(to);
            pairs.push({ from, to });
        });
    };

    match((old, now) => keyOf(old) === keyOf(now));
    match((old, now) => old.tool === now.tool);
    match((_old, _now, from, to) => from === to);

    return pairs.sort((left, right) => left.to - right.to);
};

/**
 * The pairs that kept their order among each other: the longest run whose old places rise with the new ones.
 * Of two rules that changed places, the one that now comes first is the one that moved.
 */
const unmoved = (pairs: ReadonlyArray<Pair>): ReadonlySet<Pair> => {
    const best: { length: number; previous: number }[] = [];

    pairs.forEach((pair, index) => {
        let length = 1;
        let previous = -1;

        for (let earlier = 0; earlier < index; earlier++) {
            const candidate = best[earlier];
            const other = pairs[earlier];

            if (
                candidate !== undefined &&
                other !== undefined &&
                other.from < pair.from &&
                candidate.length + 1 >= length
            ) {
                length = candidate.length + 1;
                previous = earlier;
            }
        }

        best.push({ length, previous });
    });

    let at = best.reduce(
        (top, entry, index) =>
            entry.length >= (best[top]?.length ?? 0) ? index : top,
        -1
    );

    const kept = new Set<Pair>();

    while (at !== -1) {
        const pair = pairs[at];

        if (pair !== undefined) kept.add(pair);

        at = best[at]?.previous ?? -1;
    }

    return kept;
};

const meets = (left: ToolRule, right: ToolRule): boolean =>
    globsMeet(left.tool, right.tool);

/** The first rule of a list that decides every call `rule` could match, if one does. */
const decider = (
    list: ReadonlyArray<ToolRule>,
    rule: ToolRule
): ToolRule | undefined => list.find((other) => shadows(other, rule));

/** The changes of one rule that is in both lists: its pattern, its conditions and its tier. */
const pairChanges = (
    old: ToolRule,
    now: ToolRule,
    to: number
): PolicyChange[] => {
    const lets = TIER_REACH[now.tier] > 0;

    // A rule that lets calls run widens when its new pattern reaches a tool the old one did not, or lets more
    // through. A rule that stopped calls or asked first widens when its new pattern lets go of a tool: a later
    // rule may let that tool run.
    if (old.tool !== now.tool)
        return [
            change(
                "tools",
                `Tool rule ${to + 1}: ${ruleLabel(old)} (${tierName(old.tier)}) is now ${ruleLabel(now)} (${tierName(now.tier)}).`,
                (lets &&
                    (!globCovers(old.tool, now.tool) ||
                        TIER_REACH[now.tier] > TIER_REACH[old.tier])) ||
                    (TIER_REACH[old.tier] < 2 &&
                        !globCovers(now.tool, old.tool))
            ),
        ];

    const lines: PolicyChange[] = [];

    if (keyOf(old) !== keyOf(now)) {
        const before = Object.entries(old.args ?? {});
        const kept = Object.entries(now.args ?? {});

        // Only more conditions, with the old ones as they were, make the rule match fewer calls.
        const narrowed = before.every(([name, pattern]) =>
            kept.some(([key, value]) => key === name && value === pattern)
        );

        lines.push(
            change(
                "tools",
                `${code(now.tool)}: it now matches ${kept.length === 0 ? "calls with any arguments" : `only calls with ${code(conditions(now))}`} (before: ${before.length === 0 ? "any arguments" : code(conditions(old))}).`,
                lets ? !narrowed : narrowed
            )
        );
    }

    if (old.tier !== now.tier)
        lines.push(
            change(
                "tools",
                `${ruleLabel(now)}: ${tierName(old.tier)} → ${tierName(now.tier)}.`,
                TIER_REACH[now.tier] > TIER_REACH[old.tier]
            )
        );

    return lines;
};

/**
 * The change of a rule that moved among the rules that stayed: which rules it is now tried before, or after. It
 * widens when it now comes before a stricter rule for some of the same tools, or after a more permissive one.
 */
const moveChange = (
    pair: Pair,
    pairs: ReadonlyArray<Pair>,
    after: ReadonlyArray<ToolRule>
): PolicyChange | undefined => {
    const rule = after[pair.to];

    if (rule === undefined) return undefined;

    const jumped = pairs
        .filter(
            (other) =>
                other !== pair && other.from < pair.from !== other.to < pair.to
        )
        .flatMap((other) => {
            const passed = after[other.to];

            return passed === undefined
                ? []
                : [{ rule: passed, nowBefore: pair.to < other.to }];
        });

    if (jumped.length === 0) return undefined;

    const earlier = jumped.filter((entry) => entry.nowBefore);
    const later = jumped.filter((entry) => !entry.nowBefore);

    const names = (list: typeof jumped) =>
        list.map((entry) => ruleLabel(entry.rule)).join(", ");

    const widening = jumped.some(
        (entry) =>
            meets(entry.rule, rule) &&
            (entry.nowBefore
                ? TIER_REACH[rule.tier] > TIER_REACH[entry.rule.tier]
                : TIER_REACH[entry.rule.tier] > TIER_REACH[rule.tier])
    );

    return change(
        "tools",
        `Tool rule ${ruleLabel(rule)} (${tierName(rule.tier)}) moved from position ${pair.from + 1} to ${pair.to + 1}: ${[
            earlier.length > 0
                ? `it is now tried before ${names(earlier)}`
                : "",
            later.length > 0 ? `it is now tried after ${names(later)}` : "",
        ]
            .filter((part) => part !== "")
            .join(", and ")}.`,
        widening
    );
};

/** What differs between two lists of tool rules. */
export const toolChanges = (
    before: ReadonlyArray<ToolRule>,
    after: ReadonlyArray<ToolRule>
): PolicyChange[] => {
    if (same(before, after)) return [];

    const pairs = paired(before, after);
    const kept = unmoved(pairs);

    return [
        ...after.flatMap((rule, to) => {
            if (pairs.some((pair) => pair.to === to)) return [];

            const start = `New tool rule at position ${to + 1}: ${ruleLabel(rule)}, ${tierName(rule.tier)}.`;
            const earlier = decider(after.slice(0, to), rule);

            // An earlier rule decides all of its calls: the new rule changes nothing.
            if (earlier !== undefined)
                return [
                    change(
                        "tools",
                        `${start} It never applies: rule ${after.indexOf(earlier) + 1}, ${ruleLabel(earlier)}, always matches first.`
                    ),
                ];

            // What decided all of these calls before, if one rule did: the new rule widens when it lets more
            // through than that one. With no such rule, some of its calls did not run at all.
            const was = decider(before, rule);

            return [
                change(
                    "tools",
                    start,
                    TIER_REACH[rule.tier] >
                        (was === undefined ? 0 : TIER_REACH[was.tier])
                ),
            ];
        }),
        ...pairs.flatMap((pair) => {
            const old = before[pair.from];
            const now = after[pair.to];

            return old === undefined || now === undefined
                ? []
                : pairChanges(old, now, pair.to);
        }),
        ...pairs.flatMap((pair) => {
            const moved = kept.has(pair)
                ? undefined
                : moveChange(pair, pairs, after);

            return moved === undefined ? [] : [moved];
        }),
        ...before.flatMap((rule, from) => {
            if (pairs.some((pair) => pair.from === from)) return [];

            const next = decider(after, rule);

            // The rule protected when what decides its calls now lets more through: the one rule that takes all
            // of them, or, with none, any rule for some of the same tools.
            const widening =
                next === undefined
                    ? after.some(
                          (other) =>
                              meets(other, rule) &&
                              TIER_REACH[other.tier] > TIER_REACH[rule.tier]
                      )
                    : TIER_REACH[next.tier] > TIER_REACH[rule.tier];

            return [
                change(
                    "tools",
                    `Tool rule ${ruleLabel(rule)} (${tierName(rule.tier)}) removed: ${
                        next === undefined
                            ? "a later rule that matches decides its calls, and with none they do not run."
                            : `rule ${after.indexOf(next) + 1}, ${ruleLabel(next)} (${tierName(next.tier)}), decides its calls now.`
                    }`,
                    widening
                ),
            ];
        }),
    ];
};
