// The Policy as the editor changes it: the text forms of a listed person, of a tool rule's argument conditions and
// of a work rule's condition; what a field must hold before a save; a draft moved onto a newer revision; and a
// rule moved in the order. What a change means for haumea is not decided here: the API answers that.
import type {
    Listed,
    PolicyConfig,
    Rule,
    SourcePolicy,
    ToolRule,
} from "@/lib/api";
import type { SampleFields, SampleValue } from "@/lib/api/policy-review";

/** Whether two parts of a Policy hold the same. */
export const same = <T>(left: T, right: T): boolean =>
    JSON.stringify(left) === JSON.stringify(right);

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

/** The condition of a work rule as text: its JSON, or nothing for a rule without one. */
export const whenText = (when: Rule["when"]): string =>
    when === undefined ? "" : JSON.stringify(when);

/** The condition of a text: none for an empty text, and `invalid` when the text is not a JSON object. */
export const whenOf = (text: string): Rule["when"] | "invalid" => {
    if (text.trim() === "") return undefined;

    if (!text.trim().startsWith("{")) return "invalid";

    try {
        // SAFETY: haumea checks the shape again at each review and at the save, and refuses an unknown field.
        const parsed: Rule["when"] = JSON.parse(text);

        return parsed;
    } catch {
        return "invalid";
    }
};

/** The arguments of a sample tool call: a JSON object, `{}` for an empty text, or `invalid`. */
export const sampleOf = (text: string): SampleFields | "invalid" => {
    if (text.trim() === "") return {};

    try {
        // SAFETY: `JSON.parse` answers a JSON value, which `SampleValue` names in full.
        const parsed = JSON.parse(text) as SampleValue;

        return typeof parsed === "object" &&
            parsed !== null &&
            !Array.isArray(parsed)
            ? parsed
            : "invalid";
    } catch {
        return "invalid";
    }
};

/** A part of a sentence: plain text, or a name of the Policy that the page shows as code. */
export interface Segment {
    text: string;
    code: boolean;
}

/** A sentence of the API in its parts: the text between backticks is code. */
export const segmentsOf = (sentence: string): Segment[] =>
    sentence
        .split("`")
        .map((text, index) => ({ text, code: index % 2 === 1 }))
        .filter((segment) => segment.text !== "");

/** The list with the entry at `from` moved to `to`. A place outside the list changes nothing. */
export const moved = <T>(list: readonly T[], from: number, to: number): T[] => {
    const next = list.slice();
    const [entry] = next.splice(from, 1);

    if (entry === undefined || to < 0 || to >= list.length) return list.slice();

    next.splice(to, 0, entry);

    return next;
};

// What a field must hold before a save.

/** A field that stops the save: where it is, and the sentence beside it. */
export interface Problem {
    /** Names the field: the field in the page carries the same key. */
    key: string;
    section: "work" | "people" | "tools";
    message: string;
}

/** The sections in the order of the page: the first problem is the first a person meets. */
export const SECTION_ORDER = ["work", "people", "tools"] as const;

const NAME_CHARS = 100;
const INSTRUCTION_CHARS = 2000;
const ID_CHARS = 200;

/** The ids a work rule can have. */
export const RULE_ID = /^[a-z0-9_-]{1,80}$/;

/** What is wrong with a tool pattern, or nothing. */
export const patternProblem = (pattern: string): string | undefined => {
    if (pattern.trim() === "")
        return "A rule needs a tool name or a pattern, such as builds_*.";

    if (/\s/.test(pattern))
        return "A tool name has no spaces. Use * for any text, such as builds_*.";

    return undefined;
};

/** What is wrong with the id of a new work rule, or nothing. */
export const ruleIdProblem = (
    id: string,
    rules: readonly Rule[]
): string | undefined => {
    if (!RULE_ID.test(id))
        return "An id has lower-case letters, digits, - and _, such as failed-build.";

    return rules.some((rule) => rule.id === id)
        ? `A work rule ${id} exists already.`
        : undefined;
};

/** What is wrong with a person or machine sender to add to a list, or nothing. */
export const listedProblem = (
    id: string,
    name: string,
    list: readonly Listed[]
): string | undefined => {
    if (id.trim() === "") return "Give the id the Source uses for this sender.";

    if (id.trim().length > ID_CHARS)
        return `An id has at most ${ID_CHARS} characters.`;

    if (name.trim().length > NAME_CHARS)
        return `A name has at most ${NAME_CHARS} characters.`;

    return list.some((entry) => entry.id === id.trim())
        ? `${id.trim()} is on this list already.`
        : undefined;
};

const ruleProblems = (rule: Rule): Problem[] => [
    ...(rule.name.trim() === "" || rule.name.length > NAME_CHARS
        ? [
              {
                  key: `work:${rule.id}:name`,
                  section: "work" as const,
                  message:
                      rule.name.trim() === ""
                          ? `Work rule ${rule.id} needs a name.`
                          : `Work rule ${rule.id}: the name has more than ${NAME_CHARS} characters.`,
              },
          ]
        : []),
    ...(rule.instruction.trim() === "" ||
    rule.instruction.length > INSTRUCTION_CHARS
        ? [
              {
                  key: `work:${rule.id}:instruction`,
                  section: "work" as const,
                  message:
                      rule.instruction.trim() === ""
                          ? `Work rule ${rule.id} needs an instruction: what the agent does for this work.`
                          : `Work rule ${rule.id}: the instruction has more than ${INSTRUCTION_CHARS} characters.`,
              },
          ]
        : []),
];

/**
 * The fields of a draft that stop a save, in the order of the page. A text that a person is still typing and that
 * is not in the draft yet (argument conditions, a rule's condition) is the field's own to report.
 */
export const problemsOf = (policy: PolicyConfig): Problem[] => [
    ...policy.rules.flatMap(ruleProblems),
    ...policy.tools.flatMap((rule, index) => {
        const problem = patternProblem(rule.tool);

        return problem === undefined
            ? []
            : [
                  {
                      key: toolKey(index, "pattern"),
                      section: "tools" as const,
                      message: `Tool rule ${index + 1}: ${problem}`,
                  },
              ];
    }),
];

/** The key of a field of the tool rule at `index`. */
export const toolKey = (index: number, field: "pattern" | "args"): string =>
    `tools:${String(index).padStart(4, "0")}:${field}`;

/** Problems in the order of the page: by section, then by key. */
export const inPageOrder = (problems: readonly Problem[]): Problem[] =>
    problems
        .slice()
        .sort(
            (left, right) =>
                SECTION_ORDER.indexOf(left.section) -
                    SECTION_ORDER.indexOf(right.section) ||
                left.key.localeCompare(right.key)
        );

// A draft that fell behind: another save came while a person edited.

/** A draft moved onto a newer revision, and the parts both saves changed. */
export interface Rebased {
    policy: PolicyConfig;
    /** The parts that the draft and the other save both changed: the draft's version is kept there. */
    both: string[];
}

const EMPTY: SourcePolicy = { allowed: [], bots: [], admission: {} };

/**
 * `mine` moved from `base` onto `theirs`, part by part: the accept mode, the work rules, each Source, the tool
 * rules. A part the draft did not change takes the newer revision's; a part only the draft changed keeps the
 * draft's; a part both changed keeps the draft's and is named, so the review shows what that undoes.
 */
export const rebase = (
    base: PolicyConfig,
    theirs: PolicyConfig,
    mine: PolicyConfig
): Rebased => {
    const both: string[] = [];

    const pick = <T>(name: string, was: T, their: T, my: T): T => {
        if (same(was, my)) return their;

        if (!same(was, their) && !same(their, my)) both.push(name);

        return my;
    };

    const ids = new Set([
        ...Object.keys(theirs.sources),
        ...Object.keys(mine.sources),
    ]);

    const sources = [...ids].flatMap((id) => {
        const part = pick(
            `the people and places of ${id}`,
            base.sources[id],
            theirs.sources[id],
            mine.sources[id]
        );

        return part === undefined ? [] : [[id, part] as const];
    });

    return {
        policy: {
            mode: pick("the accept mode", base.mode, theirs.mode, mine.mode),
            rules: pick("the work rules", base.rules, theirs.rules, mine.rules),
            sources: Object.fromEntries(sources),
            tools: pick("the tool rules", base.tools, theirs.tools, mine.tools),
        },
        both,
    };
};

/** A Source's part of the Policy, or an empty one for a Source the Policy does not hold. */
export const partOf = (policy: PolicyConfig, id: string): SourcePolicy =>
    policy.sources[id] ?? EMPTY;

/** A new tool rule for one tool: it asks a person each time, the careful start. */
export const ruleFor = (tool: string): ToolRule => ({ tool, tier: "confirm" });
