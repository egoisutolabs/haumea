// Templates of the webhook kind: text with `{path.to.field}` parts, filled from a JSON body.
import { Predicate, type Schema } from "effect";

/** Read `path.to.field` from a JSON value. A missing field reads as empty text. */
export const lookup = (body: Schema.Json, path: string): string => {
    let node: Schema.Json = body;

    for (const key of path.split(".")) {
        if (
            node === null ||
            Predicate.isString(node) ||
            Predicate.isNumber(node) ||
            Predicate.isBoolean(node)
        ) {
            return "";
        }

        const next: Schema.Json | undefined = Array.isArray(node)
            ? node[Number(key)]
            : Object.entries(node).find(([name]) => name === key)?.[1];

        if (next === undefined) return "";

        node = next;
    }

    if (node === null) return "";

    return Predicate.isString(node) ? node : JSON.stringify(node);
};

/** Fill a template with fields of the body: `{a.b}` becomes the value at `a.b`. */
export const fill = (template: string, body: Schema.Json): string =>
    template.replace(/\{([^{}]+)\}/g, (_, path: string) =>
        lookup(body, path.trim())
    );
