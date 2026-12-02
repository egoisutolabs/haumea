// Owns how the structured data of a tool result is read for the page: which of three plain forms it takes (a
// table, a list of keys and values, or JSON text), and the bounds of each, so that no result makes the page long.

/** A JSON value, as a tool's `data` holds it. */
export type Json =
    | string
    | number
    | boolean
    | null
    | Json[]
    | { [key: string]: Json };

/** The most rows of a table and keys of a list, the most columns, and the most characters of a text or a cell. */
export const DATA_BOUNDS = {
    rows: 50,
    columns: 8,
    cell: 200,
    text: 20_000,
} as const;

/** What the page draws for a value. `total` is how many rows or keys the value has; the lists hold the first ones. */
export type DataView =
    | {
          form: "table";
          columns: string[];
          rows: string[][];
          total: number;
          /** How many keys the objects have in all, when more than the table shows. */
          keys: number;
      }
    | { form: "fields"; fields: [string, string][]; total: number }
    | { form: "json"; text: string; cut: boolean };

type Flat = Record<string, string | number | boolean | null>;

const isScalar = (value: Json): value is string | number | boolean | null =>
    value === null || typeof value !== "object";

const isFlat = (value: Json): value is Flat =>
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every(isScalar);

const cell = (value: Json | undefined): string => {
    if (value === undefined) return "";

    const text = typeof value === "string" ? value : JSON.stringify(value);

    return text.length <= DATA_BOUNDS.cell
        ? text
        : `${text.slice(0, DATA_BOUNDS.cell)}…`;
};

/** The whole value as JSON text with line breaks, for the copy button and for the JSON form. */
export const dataText = (data: Json): string => JSON.stringify(data, null, 2);

/**
 * The form a value is drawn in: a list of flat objects is a table, one flat object is a list of keys and values,
 * and anything else is JSON text. Each form is cut at its bound, and says how much the value has.
 */
export const dataView = (data: Json): DataView => {
    if (Array.isArray(data) && data.length > 0 && data.every(isFlat)) {
        const keys = [...new Set(data.flatMap((row) => Object.keys(row)))];
        const columns = keys.slice(0, DATA_BOUNDS.columns);

        return {
            form: "table",
            columns,
            rows: data
                .slice(0, DATA_BOUNDS.rows)
                .map((row) => columns.map((key) => cell(row[key]))),
            total: data.length,
            keys: keys.length,
        };
    }

    if (isFlat(data) && Object.keys(data).length > 0) {
        const entries = Object.entries(data);

        return {
            form: "fields",
            fields: entries
                .slice(0, DATA_BOUNDS.rows)
                .map(([key, value]) => [key, cell(value)]),
            total: entries.length,
        };
    }

    const text = dataText(data);

    return {
        form: "json",
        text: text.slice(0, DATA_BOUNDS.text),
        cut: text.length > DATA_BOUNDS.text,
    };
};

/** A few words for the closed line: what the data is, and how much of it. */
export const dataSummary = (data: Json): string => {
    const view = dataView(data);

    if (view.form === "table")
        return `${view.total} row${view.total === 1 ? "" : "s"}`;

    if (view.form === "fields")
        return `${view.total} field${view.total === 1 ? "" : "s"}`;

    return "JSON";
};
