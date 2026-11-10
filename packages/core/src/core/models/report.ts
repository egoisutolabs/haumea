// A Report: what the Executor says about its Ticket, and the evidence a result rests on.
import { Schema } from "effect";

/** The states an Executor reports for its Ticket. */
export const ReportState = Schema.Literals([
    "progress",
    "waiting",
    "ready",
    "blocked",
    "failed",
    "dropped",
]);

export type ReportState = typeof ReportState.Type;

/**
 * One fact a `ready` Report rests on: a tool call of the Ticket that succeeded, and what it showed. The entries are
 * numbered from 1 in their order, and the text cites them as `[1]`, `[2]`.
 */
export const Evidence = Schema.Struct({
    callId: Schema.String,
    claim: Schema.String,
    /** Words of the call's result, as the tool gave them. The host found them in the stored result. */
    quote: Schema.optionalKey(Schema.String),
    /** The tool of the call and its arguments as JSON, as the Journal holds them. */
    tool: Schema.optionalKey(Schema.String),
    args: Schema.optionalKey(Schema.String),
    /** When the call started (ISO), so a reader sees how old the fact is. */
    at: Schema.optionalKey(Schema.String),
});

export type Evidence = typeof Evidence.Type;

export const Report = Schema.Struct({
    state: ReportState,
    text: Schema.String,
    at: Schema.String,
    /** For `ready`: the tool calls that show the result. The host checks each one before it records the Report. */
    evidence: Schema.optionalKey(Schema.Array(Evidence)),
    /** For `ready`: what the worker did not check, said plainly. */
    unchecked: Schema.optionalKey(Schema.String),
    /** For `ready`: the Thread whose next event confirms the result, and how long to wait for it. */
    verify: Schema.optionalKey(
        Schema.Struct({ thread: Schema.String, minutes: Schema.Number })
    ),
});

export type Report = typeof Report.Type;

/** The most characters of one quote, and of the arguments shown in one reference. */
export const QUOTE_CHARS = 300;

const ARGS_CHARS = 160;

const short = (text: string, max: number): string =>
    text.length <= max ? text : `${text.slice(0, max)}…`;

/** A text as inline code in Markdown: on one line, with no backtick that would end it. */
const code = (text: string): string =>
    `\`${text.replace(/\s+/g, " ").replaceAll("`", "'").trim()}\``;

/** One entry as a numbered reference: where the fact comes from, and the words that show it. */
export const reference = (entry: Evidence, index: number): string => {
    const args =
        entry.args === undefined || entry.args === "{}"
            ? ""
            : ` ${short(entry.args, ARGS_CHARS)}`;

    // The minute of the call in UTC: a fact about a running system is only as good as it is new.
    const read =
        entry.at === undefined
            ? ""
            : ` (read ${entry.at.slice(0, 16).replace("T", " ")} UTC)`;

    const source =
        entry.tool === undefined
            ? ""
            : `${code(`${entry.tool}${args}`)}${read}: `;

    return `[${index + 1}] ${source}${entry.quote === undefined ? entry.claim : code(entry.quote)}`;
};

/**
 * The numbered references of a Report, for the end of the result a person reads. None without evidence. The result
 * is Markdown: each reference is a paragraph of its own, and what a tool gave is code, so no character of it is
 * read as formatting.
 */
export const references = (
    evidence: ReadonlyArray<Evidence>
): string | undefined =>
    evidence.length === 0
        ? undefined
        : ["**Evidence**", ...evidence.map(reference)].join("\n\n");

/** The numbers a text cites, such as `[2]`, that have no entry among `count` references. An index such as `hosts[0]` is no citation. */
export const strayCitations = (
    text: string,
    count: number
): ReadonlyArray<number> =>
    Array.from(
        new Set(
            Array.from(text.matchAll(/(?<![\w\]])\[(\d{1,2})\]/g), (match) =>
                Number(match[1])
            )
        )
    ).filter((cited) => cited < 1 || cited > count);
