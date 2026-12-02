// Owns what differs between two Policies, as sentences a person can check before applying one: which tool rule
// changes tier, moves or goes, who may ask, what a message becomes, what haumea starts by itself. A change that
// removes a protection is marked as widening and comes first. The review before a save and the list of saved
// revisions read the same sentences, so a revision says what its save was shown to change.
import { admissionOf, STRENGTH_ORDER } from "../../core/policy/admission.ts";
import type {
    Listed,
    PolicyConfig,
    Rule,
    SourcePolicy,
} from "../../core/policy/config.ts";
import { ADMISSION_TERMS, CELL_TERMS } from "./terms.ts";
import { change, code, type PolicyChange } from "./change.ts";
import { toolChanges } from "./tool-changes.ts";

export type { PolicyChange, PolicySection } from "./change.ts";

/** What a save never changes, for the review to say beside the changes. */
export const NOT_AFFECTED: ReadonlyArray<string> = [
    "Work that already runs is not stopped. Each open piece of work gets a note that the Policy changed.",
    "A tool call that waits for a person's answer keeps waiting. It runs only if the new Policy does not forbid it when the answer comes.",
    "The Sources, the models, the tool servers and the limits stay as they are: they are in the config file.",
];

const same = <T>(left: T, right: T): boolean =>
    JSON.stringify(left) === JSON.stringify(right);

// The accept mode and the work rules.

const enabledRules = (policy: PolicyConfig): string =>
    policy.rules
        .filter((rule) => rule.enabled)
        .map((rule) => code(rule.id))
        .join(", ");

const modeChange = (
    before: PolicyConfig,
    after: PolicyConfig
): PolicyChange[] => {
    if (before.mode === after.mode) return [];

    const start = `Accept mode ${before.mode} → ${after.mode}:`;
    const rules = enabledRules(after);

    if (after.mode === "auto")
        return [
            change(
                "work",
                rules === ""
                    ? `${start} haumea may start work by itself. No work rule is on, so nothing starts until one is.`
                    : `${start} haumea will start work by itself that a work rule allows: ${rules}.`,
                true
            ),
        ];

    const stops =
        before.mode === "auto"
            ? " Work it started by itself makes no more tool calls."
            : "";

    return [
        change(
            "work",
            after.mode === "observe"
                ? `${start} haumea starts no work by itself; it records what it would start.${stops}`
                : `${start} haumea starts work only when an allowed person asks.${stops}`
        ),
    ];
};

const added = <T>(before: ReadonlyArray<T>, after: ReadonlyArray<T>) =>
    after.filter((entry) => !before.includes(entry));

const ruleChanges = (old: Rule, now: Rule): PolicyChange[] => {
    const name = `Work rule ${code(now.id)}`;
    const lines: PolicyChange[] = [];

    if (old.enabled !== now.enabled)
        lines.push(
            now.enabled
                ? change(
                      "work",
                      `${name} turned on: haumea may start this work by itself when the accept mode is auto.`,
                      true
                  )
                : change(
                      "work",
                      `${name} turned off: no new work starts under it, and work it started makes no more tool calls.`
                  )
        );

    if (old.name !== now.name)
        lines.push(change("work", `${name}: its name is now "${now.name}".`));

    if (old.instruction !== now.instruction)
        lines.push(
            change(
                "work",
                `${name}: what the agent is told to do changed.`,
                now.enabled
            )
        );

    if (!same(old.when, now.when))
        lines.push(
            change(
                "work",
                now.when === undefined
                    ? `${name}: it has no condition any more, so the model alone decides which events are its work.`
                    : `${name}: it is now only for events with ${code(JSON.stringify(now.when))}.`,
                // A condition that is new only narrows the rule; one that changed or went can let more events in.
                now.enabled && old.when !== undefined
            )
        );

    const lets = added(old.tools ?? [], now.tools ?? []);
    const asks = added(now.tools ?? [], old.tools ?? []);

    if (lets.length > 0)
        lines.push(
            change(
                "work",
                `${name}: its work may now run ${lets.map(code).join(", ")} without asking a person, where the tool's tier is auto.`,
                true
            )
        );

    if (asks.length > 0)
        lines.push(
            change(
                "work",
                `${name}: its work asks a person again before ${asks.map(code).join(", ")}.`
            )
        );

    return lines;
};

const rulesChanges = (
    before: PolicyConfig,
    after: PolicyConfig
): PolicyChange[] => [
    ...after.rules.flatMap((rule) => {
        const old = before.rules.find((entry) => entry.id === rule.id);

        if (old !== undefined) return ruleChanges(old, rule);

        return [
            change(
                "work",
                rule.enabled
                    ? `Work rule ${code(rule.id)} added and on: haumea may start this work by itself when the accept mode is auto.`
                    : `Work rule ${code(rule.id)} added, off: it starts nothing until it is turned on.`,
                rule.enabled
            ),
        ];
    }),
    ...before.rules
        .filter((rule) => !after.rules.some((entry) => entry.id === rule.id))
        .map((rule) =>
            change(
                "work",
                `Work rule ${code(rule.id)} removed: no new work starts under it, and work it started makes no more tool calls.`
            )
        ),
];

// The people, the machine senders and the admission rows of each Source.

const NO_PART: SourcePolicy = { allowed: [], bots: [], admission: {} };

const who = (entry: Listed): string =>
    entry.name === undefined || entry.name === ""
        ? code(entry.id)
        : `${entry.name} (${code(entry.id)})`;

const listed = (
    before: ReadonlyArray<Listed>,
    after: ReadonlyArray<Listed>,
    came: (entry: Listed) => PolicyChange,
    went: (entry: Listed) => PolicyChange
): PolicyChange[] => [
    ...after.flatMap((entry) =>
        before.some((old) => old.id === entry.id) ? [] : [came(entry)]
    ),
    ...before.flatMap((entry) =>
        after.some((now) => now.id === entry.id) ? [] : [went(entry)]
    ),
];

const place = (row: string): string =>
    row === "*"
        ? "every place without a row of its own"
        : `the place ${code(row)}`;

const admissionChanges = (
    id: string,
    before: PolicyConfig,
    after: PolicyConfig
): PolicyChange[] => {
    const rows = new Set([
        ...Object.keys(before.sources[id]?.admission ?? {}),
        ...Object.keys(after.sources[id]?.admission ?? {}),
    ]);

    const lines = [...rows].flatMap((row) =>
        CELL_TERMS.flatMap(({ cell, message }) => {
            const old = admissionOf(before, id, row, cell);
            const now = admissionOf(after, id, row, cell);

            return old === now
                ? []
                : [
                      change(
                          "people",
                          `On ${id}, in ${place(row)}: ${message} is now ${ADMISSION_TERMS[now]} (before: ${ADMISSION_TERMS[old]}).`,
                          STRENGTH_ORDER[now] > STRENGTH_ORDER[old]
                      ),
                  ];
        })
    );

    // Rows can come or go with the same answers as before: the table changed, and no message is treated otherwise.
    return lines.length === 0 &&
        !same(before.sources[id]?.admission, after.sources[id]?.admission) &&
        before.sources[id] !== undefined &&
        after.sources[id] !== undefined
        ? [
              change(
                  "people",
                  `On ${id}: the rows of the places changed, and every message gets the same answer as before.`
              ),
          ]
        : lines;
};

const sourceChanges = (
    id: string,
    before: PolicyConfig,
    after: PolicyConfig
): PolicyChange[] => {
    const old = before.sources[id];
    const now = after.sources[id];

    return [
        ...(old === undefined
            ? [
                  change(
                      "people",
                      `Source ${code(id)} added to the Policy: haumea now looks at its messages.`
                  ),
              ]
            : []),
        ...(now === undefined
            ? [
                  change(
                      "people",
                      `Source ${code(id)} removed from the Policy: every message from it is ignored, and work asked for there makes no more tool calls.`
                  ),
              ]
            : []),
        ...listed(
            (old ?? NO_PART).allowed,
            (now ?? NO_PART).allowed,
            (entry) =>
                change(
                    "people",
                    `${who(entry)} may now ask haumea for work on ${id}, and approve its tool calls there.`,
                    true
                ),
            (entry) =>
                change(
                    "people",
                    `${who(entry)} may no longer ask haumea for work on ${id}. Work this person asked for makes no more tool calls.`
                )
        ),
        ...listed(
            (old ?? NO_PART).bots,
            (now ?? NO_PART).bots,
            (entry) =>
                change(
                    "people",
                    `Messages of the machine sender ${who(entry)} on ${id} are now judged against the work rules.`,
                    true
                ),
            (entry) =>
                change(
                    "people",
                    `Messages of the machine sender ${who(entry)} on ${id} are now ignored.`
                )
        ),
        ...admissionChanges(id, before, after),
    ];
};

/**
 * What applying `after` over `before` changes, one sentence for each thing. The changes that remove a protection
 * come first; among the others the order is the page's: the automatic work, the people, the tools.
 */
export const policyChanges = (
    before: PolicyConfig,
    after: PolicyConfig
): ReadonlyArray<PolicyChange> => {
    const sources = new Set([
        ...Object.keys(before.sources),
        ...Object.keys(after.sources),
    ]);

    const all = [
        ...modeChange(before, after),
        ...rulesChanges(before, after),
        ...[...sources].flatMap((id) => sourceChanges(id, before, after)),
        ...toolChanges(before.tools, after.tools),
    ];

    return [
        ...all.filter((entry) => entry.widening),
        ...all.filter((entry) => !entry.widening),
    ];
};
