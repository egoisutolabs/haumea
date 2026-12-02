// Owns the plain sentence for a value that does not fit a Schema of the plugin contract. A plugin author reads it:
// it names the place as the author wrote it (`hooks.onToolCall`, `tools[0].name`), and for a name that does not
// exist it lists the names that do.
import { Predicate, type Schema, SchemaAST, SchemaIssue } from "effect";

type Path = ReadonlyArray<PropertyKey>;

/** How to decode a value whose fault `schemaFault` tells: every fault is found, so the nearest form can be chosen. */
export const LOOSE = { errors: "all" } as const;

/** As `LOOSE`, and a name that the Schema does not have is a fault. */
export const STRICT = { onExcessProperty: "error", errors: "all" } as const;

/** The first fault of an issue tree, with the place it is at. */
interface Found {
    readonly path: Path;
    readonly issue: SchemaIssue.Issue;
}

const count = (issue: SchemaIssue.Issue): number => {
    switch (issue._tag) {
        case "Pointer":
        case "Encoding":
            return count(issue.issue);
        case "Composite":
        case "AnyOf":
            return Math.max(
                1,
                issue.issues.reduce((sum, inner) => sum + count(inner), 0)
            );
        default:
            return 1;
    }
};

const first = (issue: SchemaIssue.Issue, path: Path): Found => {
    switch (issue._tag) {
        case "Pointer":
            return first(issue.issue, [...path, ...issue.path]);
        case "Composite":
            return first(issue.issues[0], path);
        case "Encoding":
            return first(issue.issue, path);
        case "AnyOf": {
            // Of the forms a value may have, tell the fault of the one it is nearest to: the one with the fewest.
            const [nearest] = [...issue.issues].sort(
                (a, b) => count(a) - count(b)
            );

            return nearest === undefined
                ? { path, issue }
                : first(nearest, path);
        }

        default:
            return { path, issue };
    }
};

/** The place as the author wrote it: `tools[0].name`. */
export const placeText = (path: Path): string =>
    path.reduce<string>(
        (text, key) =>
            Predicate.isNumber(key)
                ? `${text}[${key}]`
                : `${text}${text === "" ? "" : "."}${String(key)}`,
        ""
    );

/** The length of the text at a place of `value`, or nothing when no text is there. */
const textLengthAt = <V extends object>(
    value: V,
    path: Path
): number | undefined => {
    let at: object = value;

    for (const [index, key] of path.entries()) {
        const next = Predicate.hasProperty(at, key) ? at[key] : undefined;

        if (index === path.length - 1)
            return Predicate.isString(next) ? next.length : undefined;

        if (!Predicate.isObjectOrArray(next)) return undefined;

        at = next;
    }

    return undefined;
};

/** What a value holds at its top, in words: one of them, and all of them. */
export type Nouns = readonly [one: string, all: string];

const PARTS: Nouns = ["a part of a plugin", "parts"];

/** The nouns for the settings of a plugin. */
export const SETTINGS: Nouns = ["a setting of this plugin", "settings"];

/** What the parent of a name that does not exist holds: one of them, and all of them. */
const nounsAt = (parent: Path, top: Nouns): Nouns => {
    if (parent.length === 0) return top;

    return parent.at(-1) === "hooks"
        ? ["a hook", "hooks"]
        : [`a field of \`${placeText(parent)}\``, "fields"];
};

const unknownName = (path: Path, ast: SchemaAST.AST, top: Nouns): string => {
    const [one, all] = nounsAt(path.slice(0, -1), top);

    const names = SchemaAST.isObjects(ast)
        ? ast.propertySignatures
              .map((signature) => String(signature.name))
              .filter((name) => !name.startsWith("_"))
        : [];

    return `\`${placeText(path)}\` is not ${one}.${names.length === 0 ? "" : ` The ${all} are: ${names.join(", ")}.`}`;
};

const format = SchemaIssue.makeFormatterDefault();

const lowerFirst = (text: string): string =>
    text.slice(0, 1).toLowerCase() + text.slice(1);

/** A text over its limit: the length it has and the length it may have. Nothing for another check. */
const overLimit = (
    issue: SchemaIssue.Issue,
    length: number | undefined
): string | undefined => {
    const limit =
        issue._tag === "Filter"
            ? issue.filter.annotations?.arbitraryConstraint?.maxLength
            : undefined;

    return length !== undefined && Predicate.isNumber(limit) && length > limit
        ? `has ${length} characters; the limit is ${limit}`
        : undefined;
};

/** Every fault of an issue tree, each with its place. Of the forms a value may have, only the nearest one counts. */
const all = (issue: SchemaIssue.Issue, path: Path): ReadonlyArray<Found> => {
    switch (issue._tag) {
        case "Pointer":
            return all(issue.issue, [...path, ...issue.path]);
        case "Composite":
            return issue.issues.flatMap((inner) => all(inner, path));
        case "Encoding":
            return all(issue.issue, path);
        case "AnyOf":
            return [first(issue, path)];
        default:
            return [{ path, issue }];
    }
};

/** One fault as a sentence. `value` is what was checked, so that a text over its limit is told with its length. */
const sentence = <V extends object>(
    { path, issue }: Found,
    value: V,
    top: Nouns
): string => {
    const place = path.length === 0 ? "it" : `\`${placeText(path)}\``;

    if (issue._tag === "UnexpectedKey")
        return unknownName(path, issue.ast, top);

    if (issue._tag === "MissingKey") return `${place} is missing.`;

    const over = overLimit(issue, textLengthAt(value, path));

    return over === undefined
        ? `${place} is not valid: ${lowerFirst(format(issue))}.`
        : `${place} ${over}.`;
};

/**
 * Why `value` does not fit, in one sentence: the first fault of the Schema's answer, decoded with `LOOSE` or
 * `STRICT`. `value` is what was checked, so that a text over its limit is told with its length.
 */
export const schemaFault = <V extends object>(
    error: Schema.SchemaError,
    value: V,
    top: Nouns = PARTS
): string => sentence(first(error.issue, []), value, top);

/** Every fault of the Schema's answer, one sentence each, in the order the Schema found them. */
export const schemaFaults = <V extends object>(
    error: Schema.SchemaError,
    value: V,
    top: Nouns = PARTS
): ReadonlyArray<string> => [
    ...new Set(
        all(error.issue, []).map((found) => sentence(found, value, top))
    ),
];

/** A plugin that cannot be used, with every fault that was found in it. The message has them all. */
export class PluginFaults extends TypeError {
    readonly faults: ReadonlyArray<string>;

    constructor(faults: ReadonlyArray<string>) {
        super(faults.join("\n"));
        this.faults = faults;
    }
}

/** The faults of a failure of a plugin's load: all of them when it holds several, else its one message. */
export const faultsOf = <Failure>(error: Failure): ReadonlyArray<string> =>
    error instanceof PluginFaults
        ? error.faults
        : [error instanceof Error ? error.message : String(error)];
