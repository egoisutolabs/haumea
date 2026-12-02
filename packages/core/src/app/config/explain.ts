// Explains a mistake in the config file to the person who made it: text that is not JSON, a key the config does
// not have, a value of the wrong type, and a key that is missing. Every command prints these lines, never the schema.
import { Predicate, Schema, SchemaIssue } from "effect";

type Path = ReadonlyArray<PropertyKey>;

/** `http.port`, `policy.tools[0].tier`: a place in the config as a person writes it. */
const placeOf = (path: Path): string =>
    path.reduce<string>((text, key) => {
        if (Predicate.isNumber(key)) return `${text}[${key}]`;

        return text === "" ? String(key) : `${text}.${String(key)}`;
    }, "");

const isFields = Schema.is(Schema.Record(Schema.String, Schema.Json));

/** The value at a place of the file as it is written, so a secret is shown as its `env:NAME`, not as its value. */
const valueAt = (raw: Schema.Json | undefined, path: Path) =>
    path.reduce<Schema.Json | undefined>((value, key) => {
        if (Array.isArray(value)) return value[Number(key)];

        return isFields(value) && Object.hasOwn(value, key)
            ? value[String(key)]
            : undefined;
    }, raw);

/** What a value is, in words: `the text "abc"`, `the number 5`, `a list`. */
const described = (value: Schema.Json): string => {
    if (Predicate.isString(value)) return `the text ${JSON.stringify(value)}`;

    if (Predicate.isNumber(value)) return `the number ${value}`;

    if (Array.isArray(value)) return "a list";

    return Predicate.isObject(value) ? "an object" : String(value);
};

const WORDS = new Map([
    ["number", "a number"],
    ["string", "a text"],
    ["boolean", "true or false"],
    ["object", "an object"],
    ["array", "a list"],
]);

const format = SchemaIssue.makeFormatterStandardSchemaV1();

/** What a place must hold, from the schema's own words: `a number`, `one of "read", "auto"`. */
const expected = (issue: SchemaIssue.Issue): string => {
    const text = (format(issue).issues[0]?.message ?? "a valid value").replace(
        /^Expected /,
        ""
    );

    if (/^"[^"]*"( \| "[^"]*")+$/.test(text))
        return `one of ${text.replaceAll(" | ", ", ")}`;

    return WORDS.get(text) ?? text;
};

/** How many single-letter edits turn one word into the other. */
const distance = (left: string, right: string): number => {
    let row = Array.from({ length: right.length + 1 }, (_, index) => index);

    for (let at = 1; at <= left.length; at++) {
        const next = [at];

        for (let index = 1; index <= right.length; index++)
            next.push(
                Math.min(
                    (row[index] ?? 0) + 1,
                    (next[index - 1] ?? 0) + 1,
                    (row[index - 1] ?? 0) +
                        (left[at - 1] === right[index - 1] ? 0 : 1)
                )
            );
        row = next;
    }

    return row[right.length] ?? 0;
};

/** The known word a person most likely meant: at most two letters away. Nothing when none is that near. */
export const meant = (
    key: string,
    keys: ReadonlyArray<string>
): string | undefined =>
    keys.reduce<{ readonly known?: string; readonly far: number }>(
        (best, known) => {
            const far = distance(key, known);

            return far < best.far ? { known, far } : best;
        },
        { far: 3 }
    ).known;

/**
 * What the checked value is, for the words of a mistake: `the config` with its `key`s, or another value that is
 * decoded strictly, such as the answer of a Source kind's `setup` with its `field`s.
 */
export interface Whole {
    readonly name: string;
    readonly part: string;
}

const CONFIG: Whole = { name: "the config", part: "key" };

/** The line for a key that the config does not have, with the keys it has there. */
const unknownKey = (
    path: Path,
    keys: ReadonlyArray<string>,
    whole: Whole
): string => {
    const parent = placeOf(path.slice(0, -1));
    const close = meant(String(path.at(-1)), keys);

    const hint =
        close === undefined
            ? ""
            : ` Did you mean \`${placeOf([...path.slice(0, -1), close])}\`?`;

    return `\`${placeOf(path)}\` is not a ${whole.part} of ${whole.name}.${hint} The ${whole.part}s of ${parent === "" ? whole.name : `\`${parent}\``} are: ${keys.join(", ")}.`;
};

/** One line for each mistake under an issue. `keys` are the keys of the object the issue is in. */
const lines = (
    issue: SchemaIssue.Issue,
    raw: Schema.Json | undefined,
    path: Path,
    keys: ReadonlyArray<string>,
    whole: Whole
): ReadonlyArray<string> => {
    if (issue._tag === "Pointer")
        return lines(issue.issue, raw, [...path, ...issue.path], keys, whole);

    if (issue._tag === "Composite") {
        const own =
            issue.ast._tag === "Objects"
                ? issue.ast.propertySignatures.map((key) => String(key.name))
                : keys;

        return issue.issues.flatMap((inner) =>
            lines(inner, raw, path, own, whole)
        );
    }

    // A value that may have one of several forms and fits none: say what each form lacks.
    if (issue._tag === "AnyOf" && issue.issues.length > 0) {
        const forms = issue.issues.map((inner) =>
            lines(inner, raw, path, keys, whole)
        );

        // The form the value is nearest to, when one is: the one with the fewest mistakes, and of two with as
        // many, the one that has a key the person nearly wrote.
        const fewest = Math.min(...forms.map((form) => form.length));
        const few = forms.filter((form) => form.length === fewest);

        const hinted = few.filter((form) =>
            form.some((line) => line.includes("Did you mean"))
        );

        const nearest = hinted.length === 1 ? hinted : few;

        if (nearest.length === 1) return nearest[0] ?? [];

        const joined = forms.map((form) =>
            form.map((line) => line.replace(/\.$/, "")).join(", and ")
        );

        return [`${[...new Set(joined)].join("; or ")}.`];
    }

    const place = placeOf(path);

    if (issue._tag === "UnexpectedKey") return [unknownKey(path, keys, whole)];

    if (issue._tag === "MissingKey") return [`\`${place}\` is missing.`];

    const value = valueAt(raw, path);
    const actual = value === undefined ? "" : `, and it is ${described(value)}`;

    return [
        `${place === "" ? `${whole.name.slice(0, 1).toUpperCase()}${whole.name.slice(1)}` : `\`${place}\``} must be ${expected(issue)}${actual}.`,
    ];
};

/**
 * The mistakes of a config that does not fit its schema, one plain line each. `raw` is the file as it is written:
 * with it, a line also says what the value is. `at` is the place of the decoded part, when it is not the whole config.
 * `whole` names another value than the config, so that a mistake in it is not called one of the config.
 */
export const configMistakes = (
    issue: SchemaIssue.Issue,
    raw?: Schema.Json,
    at: ReadonlyArray<string> = [],
    whole: Whole = CONFIG
): ReadonlyArray<string> => [...new Set(lines(issue, raw, at, [], whole))];

const MISSPELT = /^`([^`]+)` is not a [^.]*\. Did you mean `([^`]+)`\?/;
const MISSING = /^`([^`]+)` is missing/;

/**
 * One line for each mistake a person made. A needed key that is misspelt reads as two lines, one for the key that
 * is not known and one for the key that is missing: they are one mistake, and the first line says both.
 */
export const perMistake = (
    lines: ReadonlyArray<string>
): ReadonlyArray<string> => {
    const missing = new Set(
        lines.flatMap((line) => MISSING.exec(line)?.[1] ?? [])
    );

    /** The place a misspelt key was meant to be, when that place is missing. */
    const meantPlace = (line: string): string | undefined => {
        const [, place = "", close = ""] = MISSPELT.exec(line) ?? [];
        const wanted = `${place.slice(0, place.lastIndexOf(".") + 1)}${close.split(".").at(-1) ?? ""}`;

        return place !== "" && missing.has(wanted) ? wanted : undefined;
    };

    const said = new Set(lines.flatMap((line) => meantPlace(line) ?? []));

    return lines.flatMap((line) => {
        if (said.has(MISSING.exec(line)?.[1] ?? "")) return [];

        return [
            meantPlace(line) === undefined
                ? line
                : line.replace(
                      /( Did you mean `[^`]+`)\?/,
                      "$1, which is needed and missing?"
                  ),
        ];
    });
};

/** The message for the mistakes of the config `file`: the file, then one line for each mistake a person made. */
export const mistakesText = (
    file: string,
    lines: ReadonlyArray<string>
): string => {
    const mistakes = perMistake(lines);

    return mistakes.length === 1
        ? `${file} has a mistake: ${mistakes[0] ?? ""}`
        : `${file} has ${mistakes.length} mistakes:\n${mistakes.map((line) => `  ${line}`).join("\n")}`;
};

/** Where a JSON text goes wrong, and what the reader wanted there. */
interface Fault {
    readonly at: number;
    readonly wanted: string;
}

const SPACE = /\s*/y;

// A text may hold no control character: the range names them.
// oxlint-disable-next-line no-control-regex
const STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;

const SCALAR = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;

/** Read `pattern` at `at`, after any space. Answers where it ends, or where it does not match. */
const read = (text: string, at: number, pattern: RegExp) => {
    SPACE.lastIndex = at;
    SPACE.test(text);
    const from = SPACE.lastIndex;

    pattern.lastIndex = from;

    return { from, end: pattern.test(text) ? pattern.lastIndex : undefined };
};

/** Read the members of an object or a list up to its closing sign. Answers the end, or the fault. */
const members = (
    text: string,
    start: number,
    close: string,
    member: (at: number) => number | Fault
): number | Fault => {
    let at = read(text, start, SPACE).from;

    if (text[at] === close) return at + 1;

    for (;;) {
        const end = member(at);

        if (!Predicate.isNumber(end)) return end;
        at = read(text, end, SPACE).from;

        if (text[at] === close) return at + 1;

        if (text[at] !== ",") return { at, wanted: `a comma or \`${close}\`` };
        at = read(text, at + 1, SPACE).from;

        if (text[at] === close)
            return { at, wanted: "a value, not a comma before the end" };
    }
};

/** Read one JSON value. Answers where it ends, or the first fault. */
const value = (text: string, start: number): number | Fault => {
    const { from } = read(text, start, SPACE);

    if (text[from] === "[")
        return members(text, from + 1, "]", (at) => value(text, at));

    if (text[from] === "{")
        return members(text, from + 1, "}", (at) => {
            const key = read(text, at, STRING);

            if (key.end === undefined)
                return {
                    at: key.from,
                    wanted: 'a key in double quotes ("key")',
                };
            const colon = read(text, key.end, SPACE).from;

            return text[colon] === ":"
                ? value(text, colon + 1)
                : { at: colon, wanted: "a colon after the key" };
        });

    const word = read(text, from, text[from] === '"' ? STRING : SCALAR);

    return (
        word.end ?? {
            at: from,
            wanted:
                text[from] === '"'
                    ? "a text that ends with a double quote on the same line"
                    : "a value: a text in double quotes, a number, true, false, null, an object or a list",
        }
    );
};

/** Why a text is not JSON: the line, the column and the line itself. Nothing when it is JSON. */
export const jsonMistake = (text: string, file: string): string | undefined => {
    try {
        JSON.parse(text);

        return undefined;
    } catch {
        if (text.trim() === "") return `${file} is empty. It must hold JSON.`;

        const end = value(text, 0);

        // A whole value with more text after it: the fault is that text.
        const fault = Predicate.isNumber(end)
            ? { at: read(text, end, SPACE).from, wanted: "the end of the file" }
            : end;

        const before = text.slice(0, fault.at).split("\n");
        const line = before.length;
        const column = (before.at(-1) ?? "").length + 1;

        const found =
            fault.at >= text.length
                ? "the file ends there"
                : `it found \`${text[fault.at] ?? ""}\``;

        return `${file} is not valid JSON at line ${line}, column ${column}: the reader expected ${fault.wanted}, and ${found}.\n  ${line} | ${text.split("\n")[line - 1] ?? ""}`;
    }
};

/** A secret the config names that has no value, and where the config names it. */
interface Unset {
    readonly name: string;
    readonly path: ReadonlyArray<string>;
}

/** `sources.ci.settings.secret`, `mcp[0].headers.Authorization`: a list index is written as one. */
const settingPlace = (path: ReadonlyArray<string>): string =>
    placeOf(path.map((key) => (/^\d+$/.test(key) ? Number(key) : key)));

/** The message for secrets the config names as `env:NAME` that have no value: each with the setting that uses it. */
export const unsetSecretsText = (unset: ReadonlyArray<Unset>): string => {
    const names = [...new Set(unset.map((one) => one.name))];

    const each = names.map((name) => {
        const places = unset.flatMap((one) =>
            one.name === name ? [`\`${settingPlace(one.path)}\``] : []
        );

        return `${name} (for ${places.join(" and ")})`;
    });

    return names.length === 1
        ? `The secret ${each[0] ?? ""} is not set, or is empty. Store it with \`haumea secret set ${names[0] ?? ""}\`, or set it in the environment.`
        : `These secrets are not set, or are empty: ${each.join(", ")}. Store each with \`haumea secret set NAME\`, or set it in the environment.`;
};

/** What is wrong with a text that should be the address of an HTTP endpoint, in words. Nothing when it is one. */
const addressFault = (value: string): string | undefined => {
    if (value.trim() === "") return "is empty";

    if (/^https?:\/\//i.test(value))
        return URL.canParse(value) ? undefined : "is not a valid address";

    // `ftp://host`, `ws://host`: another kind of address. `host:4000/v1` has none: its start is the host.
    const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value)?.[1];

    return scheme === undefined
        ? "has no http:// or https:// at its start"
        : `starts with ${scheme}://, and a model endpoint is reached over http:// or https://`;
};

/**
 * The mistake of a `models.url` that is not the address of an HTTP endpoint: the setting, what is wrong with its
 * value, and an example. `written` is the value as the file has it: a secret is named, and its value is not shown.
 */
export const modelUrlMistake = (
    written: Schema.Json | undefined,
    value: string
): string | undefined => {
    const fault = addressFault(value);

    if (fault === undefined) return undefined;

    const secret = Predicate.isString(written)
        ? /^env:(.+)$/.exec(written)?.[1]
        : undefined;

    const shown =
        secret === undefined
            ? `the text ${JSON.stringify(value)}`
            : `the value of the secret ${secret}`;

    return `\`models.url\` must be the address of the model endpoint, such as https://litellm.example/v1, and ${shown} ${fault}.${secret === undefined ? "" : ` Store the address: haumea secret set ${secret}`}`;
};
