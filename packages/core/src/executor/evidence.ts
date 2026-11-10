// Verification before `ready`: a result rests on tool calls that succeeded, and the
// host checks them against the session's own history before it records the Report.
import type { Prompt } from "effect/ai";
import {
    QUOTE_CHARS,
    strayCitations,
    type Evidence,
} from "../core/models/report.ts";
import { resultsOf, type Recorded } from "./call-results.ts";

export type { Recorded } from "./call-results.ts";

/** A text with each run of white space as one space, so a quote across lines is still found. */
const flat = (text: string): string => text.replace(/\s+/g, " ").trim();

/** Why a quote does not show its call's result, or `undefined` when the result holds it. */
const quoteProblem = (
    quote: string | undefined,
    result: Recorded
): string | undefined => {
    const wanted = flat(quote ?? "");

    if (wanted === "")
        return "give `quote`: the words of the result that show the fact, copied exactly";

    if (wanted.length > QUOTE_CHARS)
        return `the quote is over ${QUOTE_CHARS} characters. Quote only the line that shows the fact`;

    return flat(result.text).includes(wanted)
        ? undefined
        : "the quote is not in the result of this call. Copy the words exactly as the tool gave them; if you did not read the result yourself, call the tool again";
};

/** The evidence with the tool and the arguments of each call, as the Report keeps it. */
export const described = (
    history: ReadonlyArray<Prompt.Message>,
    evidence: ReadonlyArray<Evidence>,
    hostTools: ReadonlySet<string>,
    recorded: ReadonlyMap<string, Recorded> = new Map()
): ReadonlyArray<Evidence> => {
    const { results } = resultsOf(history, hostTools, recorded);

    return evidence.map((entry) => {
        const result = results.get(entry.callId);

        if (result === undefined) return entry;

        const withTool = { ...entry, tool: result.name };

        const withArgs =
            result.args === undefined
                ? withTool
                : { ...withTool, args: result.args };

        return result.at === undefined
            ? withArgs
            : { ...withArgs, at: new Date(result.at).toISOString() };
    });
};

/** Why the host refuses a `ready` Report, or `undefined` when its evidence holds. */
export const evidenceProblem = (
    history: ReadonlyArray<Prompt.Message>,
    evidence: ReadonlyArray<Evidence>,
    hostTools: ReadonlySet<string>,
    /** Calls the host made for the Ticket outside the history, such as the polls of a watch. */
    recorded: ReadonlyMap<string, Recorded> = new Map(),
    /** The Journal holds a tool call of the Ticket. A compaction can take every result out of the history. */
    used = false,
    /** The text of the Report: a number it cites must be an entry of the evidence. */
    text = ""
): string | undefined => {
    const { results, hostCalls } = resultsOf(history, hostTools, recorded);

    // An answer that needed no system, such as an explanation, rests on no call.
    if (evidence.length === 0)
        return results.size === 0 && !used
            ? undefined
            : "A ready Report needs evidence: the ids of the tool calls that show the result, each with what it showed.";

    const bad = evidence.flatMap((entry) => {
        const result = results.get(entry.callId);
        const host = hostCalls.get(entry.callId);

        if (host !== undefined)
            return [
                `${entry.callId} (${host}): a host tool is not evidence. Leave it out; with no system call, report ready without evidence`,
            ];

        if (result === undefined)
            return [`${entry.callId}: no result of this id in your history`];

        if (result.failed)
            return [`${entry.callId} (${result.name}): the call failed`];

        const problem = quoteProblem(entry.quote, result);

        return problem === undefined
            ? []
            : [`${entry.callId} (${result.name}): ${problem}`];
    });

    if (bad.length === 0) {
        const stray = strayCitations(text, evidence.length);

        return stray.length === 0
            ? undefined
            : `The text cites ${stray.map((cited) => `[${cited}]`).join(", ")}, but the evidence has ${evidence.length} ${evidence.length === 1 ? "entry" : "entries"}. \`[n]\` in the text is entry n of \`evidence\`, counted from 1.`;
    }

    return `The evidence does not hold:\n${bad.join("\n")}\nCall the tool again to check the fact now, or report blocked.`;
};
