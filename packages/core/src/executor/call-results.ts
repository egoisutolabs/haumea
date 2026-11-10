// The results of a Ticket's tool calls, as the check of a `ready` Report reads them: from the session's history, and
// from the Journal for the calls the host made outside it.
import { Effect } from "effect";
import type { Prompt } from "effect/ai";
import type { Journal } from "../agent/journal.ts";

/** A tool call's result, as the check needs it. */
export interface Recorded {
    readonly name: string;
    readonly failed: boolean;
    /** The text the tool gave. */
    readonly text: string;
    /** The arguments of the call as JSON, when the Journal holds them. */
    readonly args?: string | undefined;
    /** When the call started, in epoch milliseconds, when the Journal holds it. */
    readonly at?: number | undefined;
}

/** The cited calls that the host recorded for this Ticket in the Journal, such as a watch's polls. */
export const recordedCalls = (
    journal: Journal["Service"],
    ticketId: string,
    evidence: ReadonlyArray<{ readonly callId: string }>
) =>
    Effect.gen(function* () {
        const found = new Map<string, Recorded>();

        for (const { callId } of evidence) {
            const intent = yield* journal.intent(callId);
            const outcome = yield* journal.outcome(callId);

            if (intent?.ticketId === ticketId && outcome !== undefined)
                found.set(callId, {
                    name: intent.tool,
                    failed: outcome.isError,
                    text: outcome.text,
                    args: JSON.stringify(intent.args),
                    at: intent.at,
                });
        }

        return found;
    });

/** The results of the non-host tool calls in the history, with `recorded` under them, and the host calls by id. */
export const resultsOf = (
    history: ReadonlyArray<Prompt.Message>,
    hostTools: ReadonlySet<string>,
    recorded: ReadonlyMap<string, Recorded>
) => {
    const results = new Map<string, Recorded>();

    // The host's own tools are not evidence: they show what the host did, not a fact of a system.
    const hostCalls = new Map<string, string>();

    for (const message of history) {
        if (message.role !== "tool") continue;

        for (const part of message.content) {
            if (part.type !== "tool-result") continue;

            if (hostTools.has(part.name)) hostCalls.set(part.id, part.name);
            else
                results.set(part.id, {
                    name: part.name,
                    failed: part.isFailure,
                    // The loop writes each result as text.
                    text: String(part.result),
                });
        }
    }

    // The Journal's record is the whole result and has the arguments, so it goes over the history's.
    for (const [id, result] of recorded) results.set(id, result);

    return { results, hostCalls };
};
