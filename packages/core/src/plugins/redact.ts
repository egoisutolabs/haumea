// Owns the plugin redactor: what is a secret, the written forms of it that are looked for, the one pass that
// replaces them in a text, and the two special texts: an identifier and a URL.
// A secret is a value that the config read from an `env:` reference, and nothing else. A plain string of the
// config is not a secret: a config file is not a secret store, and its words are ordinary text.
import { Context } from "effect";
import { createHmac, randomBytes } from "node:crypto";
import type { EnvReference } from "../app/config/env.ts";

// The written forms of one secret that the redactor looks for.

/**
 * The shortest value of an `env:` reference that is replaced. A value of one to three characters is in too many
 * other words: replacing it would break every text (a key "x" would change "example.com"), and it keeps nothing
 * secret. No real key is that short.
 */
export const SHORTEST_SECRET = 4;

const percent = (value: string): ReadonlyArray<string> => {
    try {
        return [
            encodeURIComponent(value),
            // The form encoding of a query: a space is `+`, and more marks are escaped.
            new URLSearchParams({ v: value }).toString().slice(2),
        ];
    } catch {
        // A lone surrogate has no percent form.
        return [];
    }
};

/**
 * The forms of a secret in a text: the value as it is, without white space around it, percent-encoded, and
 * escaped as inside a JSON string. Base64 and changed case are not forms: the redactor does not know them.
 */
export const secretForms = (value: string): ReadonlyArray<string> => {
    const forms = new Set<string>();

    for (const plain of [value, value.trim()]) {
        if (plain.length < SHORTEST_SECRET) continue;

        forms.add(plain);
        forms.add(JSON.stringify(plain).slice(1, -1));

        for (const form of percent(plain)) forms.add(form);
    }

    return [...forms];
};

// The one pass that replaces every secret of a text and leaves earlier marks as they are.

interface Span {
    readonly start: number;
    end: number;
    label: string;
    size: number;
}

/** The text that stands for a secret. `label` names where the secret came from, such as `env:NAME`. */
export const mark = (label: string): string => `[redacted:${label}]`;

const MARK = /\[redacted:([^\][]*)\]/g;

const found = (text: string, forms: ReadonlyMap<string, string>) => {
    const spans: Array<Span> = [];

    for (const [form, label] of forms)
        for (
            let at = text.indexOf(form);
            at !== -1;
            at = text.indexOf(form, at + 1)
        )
            spans.push({
                start: at,
                end: at + form.length,
                label,
                size: form.length,
            });

    return spans.sort((a, b) => a.start - b.start || b.size - a.size);
};

// Secrets that overlap become one mark, named by the longest of them: no fragment of a secret stays.
const replaced = (text: string, forms: ReadonlyMap<string, string>): string => {
    const merged: Array<Span> = [];

    for (const span of found(text, forms)) {
        const last = merged.at(-1);

        if (last === undefined || span.start >= last.end) {
            merged.push({ ...span });
            continue;
        }

        last.end = Math.max(last.end, span.end);

        if (span.size > last.size) {
            last.label = span.label;
            last.size = span.size;
        }
    }

    let safe = "";
    let cursor = 0;

    for (const span of merged) {
        safe += text.slice(cursor, span.start) + mark(span.label);
        cursor = span.end;
    }

    return safe + text.slice(cursor);
};

/**
 * Replace each form with the mark of its label. A mark of one of these labels that is in the text already is
 * kept as it is, also when a secret is a word of it: redacting a text two times gives the same text.
 */
export const replaceSecrets = (
    text: string,
    forms: ReadonlyMap<string, string>
): string => {
    const labels = new Set(forms.values());
    let safe = "";
    let cursor = 0;

    for (const match of text.matchAll(MARK)) {
        if (!labels.has(match[1] ?? "")) continue;

        safe += replaced(text.slice(cursor, match.index), forms) + match[0];
        cursor = match.index + match[0].length;
    }

    return safe + replaced(text.slice(cursor), forms);
};

// The redactor: a function of a text, made from env references, and two of them joined into one pass.

/** Format text with configured secrets replaced by their names. */
export type Redactor = (text: string) => string;

/** The redactor captured by a loaded tool. It never enters the plugin's runtime. */
export const PluginRedactor = Context.Reference<Redactor>(
    "haumea/PluginRedactor",
    {
        defaultValue: () => (text) => text,
    }
);

interface Made {
    readonly references: ReadonlyArray<EnvReference>;
    readonly others: ReadonlyArray<Redactor>;
}

// What each redactor of this module was made from, so two of them can become one pass.
const made = new WeakMap<Redactor, Made>();

const build = (
    references: ReadonlyArray<EnvReference>,
    others: ReadonlyArray<Redactor>
): Redactor => {
    const forms = new Map<string, string>();
    const kept = new Map<string, EnvReference>();

    for (const reference of references) {
        kept.set(`${reference.name}\n${reference.value}`, reference);

        for (const form of secretForms(reference.value))
            if (!forms.has(form)) forms.set(form, `env:${reference.name}`);
    }

    const redact: Redactor = (text) =>
        others.reduce(
            (safe, other) => other(safe),
            forms.size === 0 ? text : replaceSecrets(text, forms)
        );

    made.set(redact, { references: [...kept.values()], others });

    return redact;
};

/**
 * Hide the values of env references that have four or more characters, in each written form of
 * `secretForms`. The mark names the variable: `[redacted:env:NAME]`.
 */
export const pluginRedactor = (
    references: ReadonlyArray<EnvReference> = []
): Redactor => build(references, []);

/** The secrets that a redactor of this module replaces. A function that this module did not make has none. */
export const secretsOf = (redact: Redactor): ReadonlyArray<EnvReference> =>
    made.get(redact)?.references ?? [];

/**
 * One redactor for the secrets of all the given ones. It replaces in one pass, the longest secret first, so a
 * secret that holds another one leaves no fragment. A function that this module did not make runs after it.
 */
export const joinRedactors = (parts: ReadonlyArray<Redactor>): Redactor => {
    const references: Array<EnvReference> = [];
    const others: Array<Redactor> = [];

    for (const part of parts) {
        const from = made.get(part);

        if (from === undefined) others.push(part);
        else {
            references.push(...from.references);
            others.push(...from.others);
        }
    }

    return build(references, [...new Set(others)]);
};

// Valid, stable names for identifiers that contain registered secrets.

// Made one time for each process. An alias is then no hash that a person can compare with guesses of the
// secret. Only the names of a plugin's skills and helpers get one. A model's tool-call id is never renamed.
const KEY = randomBytes(32);

/** Replace secret text and keep distinct identities: the same id gives the same alias while this process runs. */
export const redactId = (value: string, redact: Redactor): string => {
    const safe = redact(value);

    if (safe === value) return value;

    const suffix = createHmac("sha256", KEY)
        .update(value)
        .digest("hex")
        .slice(0, 20);

    const prefix = safe
        .replace(/\[redacted:[^\]]*\]/g, "redacted")
        .replace(/[^a-zA-Z0-9_-]/g, "-");

    return `${prefix.slice(0, 43)}-${suffix}`;
};

// Decoded URL checks for display links and credential-free endpoint diagnostics.

// URLSearchParams tolerates malformed escapes. Escaping plus keeps its literal meaning outside a query.
const decoded = (value: string): string =>
    new URLSearchParams(
        `value=${value.replaceAll("+", "%2B").replaceAll("&", "%26")}`
    ).get("value") ?? "";

/** Hide a URL if any literal or decoded component holds a registered secret. */
export const secretUrl = (href: string, redact: Redactor): boolean => {
    const url = new URL(href);

    const components = [
        href,
        url.hostname,
        url.pathname,
        url.hash,
        url.username,
        url.password,
    ];

    for (const entry of url.searchParams) components.push(...entry);

    // Also check percent decoding without form-style plus conversion in each raw query component.
    for (const entry of url.search.slice(1).split("&"))
        components.push(...entry.split("="));

    return components.some(
        (value) =>
            redact(value) !== value || redact(decoded(value)) !== decoded(value)
    );
};

/** Show only a decoded origin, with endpoint secrets and any URL credentials replaced. */
export const redactedOrigin = (href: string, redact: Redactor): string => {
    const url = new URL(href);

    const credentials = pluginRedactor([
        { name: "model.username", value: decoded(url.username) },
        { name: "model.password", value: decoded(url.password) },
    ]);

    return redact(credentials(decoded(url.origin)));
};

/** A piece of a path this long that is only letters, digits and the signs of base64 or hex may be a token. */
const TOKEN_LIKE = /^(?=.*\d)(?=.*[a-z])[a-z0-9+_=~.-]{21,}$/i;

/**
 * A path with each piece that looks like a token replaced: more than 20 characters of the alphabet of base64 or
 * hex, with a letter and a digit. A token that a person wrote into the path as plain text is no `env:` secret, so
 * no redactor knows it; a long name of words (`chat-completions-of-the-team`) has no digit and stays.
 */
const withoutTokens = (path: string): string =>
    path
        .split("/")
        .map((piece) =>
            TOKEN_LIKE.test(piece)
                ? `[hidden: ${piece.length} characters]`
                : piece
        )
        .join("/");

/**
 * Show a decoded address with its path, so that a person sees the whole of what the config names
 * (`https://llm.example/v1`). The credentials of the URL, its query and its fragment are left out, the
 * endpoint's secrets are replaced wherever they stand, in the path too, and a piece of the path that looks like
 * a token is hidden (`withoutTokens`).
 */
export const redactedAddress = (href: string, redact: Redactor): string => {
    const url = new URL(href);

    const credentials = pluginRedactor([
        { name: "model.username", value: decoded(url.username) },
        { name: "model.password", value: decoded(url.password) },
    ]);

    const path = decoded(url.pathname).replace(/\/+$/, "");

    // The known secrets first: a piece that holds one names it, and is not hidden as an unknown token.
    const shown = redact(credentials(`${decoded(url.origin)}${path}`));
    const origin = redact(credentials(decoded(url.origin)));

    return shown.startsWith(origin)
        ? `${origin}${withoutTokens(shown.slice(origin.length))}`
        : shown;
};
