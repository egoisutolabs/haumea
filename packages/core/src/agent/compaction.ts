// Compaction: a summary replaces an old part of a long history. The design follows pi-durable, section 8.7.
import { Effect } from "effect";
import { LanguageModel, Prompt } from "effect/ai";
import {
    cutByTokens,
    cutIndex,
    type CompactionLimits,
    type TokenLimits,
} from "./compaction-cuts.ts";
import {
    SUMMARY_HEADER,
    SUMMARY_PROMPT,
    WORK_SUMMARY_PROMPT,
} from "./compaction-prompts.ts";
import { userMessage } from "./messages.ts";

export {
    cutByTokens,
    cutIndex,
    type CompactionLimits,
    type TokenLimits,
} from "./compaction-cuts.ts";

export { SUMMARY_HEADER, WORK_SUMMARY_PROMPT } from "./compaction-prompts.ts";

/** The orchestrator's summary reads the start of each tool result: its own tools give short pages. */
const ORCHESTRATOR_RESULT_CHARS = 1000;

/** Render one message as text for the summary model. */
export const renderMessage = (
    message: Prompt.Message,
    /** The most characters of one tool result the summary's writer reads. */
    resultChars = ORCHESTRATOR_RESULT_CHARS
): string => {
    if (message.role === "system") return `system: ${message.content}`;

    const parts = message.content.map((part) => {
        if (part.type === "text") return part.text;

        if (part.type === "tool-call")
            return `[call ${part.name} ${JSON.stringify(part.params)}]`;

        if (part.type === "tool-result")
            return `[result ${part.name}: ${JSON.stringify(part.result).slice(0, resultChars)}]`;

        return `[${part.type}]`;
    });

    return `${message.role}: ${parts.join(" ")}`;
};

/**
 * Compact a history: a summary message of the part before the cut, then the kept messages.
 * Answers `undefined` when the history needs no compaction.
 */
export const compact = (
    history: ReadonlyArray<Prompt.Message>,
    limits: CompactionLimits
) =>
    Effect.gen(function* () {
        const cut = cutIndex(history, limits);

        if (cut === undefined) return undefined;

        return yield* summarized(
            history,
            cut,
            SUMMARY_PROMPT,
            ORCHESTRATOR_RESULT_CHARS
        );
    });

/**
 * Compact a working agent's history when it is over `compactAtTokens`: a summary of the older part, then about
 * `keepTokens` of the newest messages. `tokens` is what the next request would carry. Answers `undefined` when the
 * history needs no compaction, or has no older part to summarize.
 */
export const compactByTokens = (
    history: ReadonlyArray<Prompt.Message>,
    tokens: number,
    limits: TokenLimits
) =>
    Effect.gen(function* () {
        if (tokens <= limits.compactAtTokens) return undefined;

        const cut = cutByTokens(history, limits.keepTokens);

        if (cut === undefined) return undefined;

        // The writer reads each tool result whole, as the agent did: the fact that matters can be anywhere in a
        // result, and a result cut at its start reads as "nothing found". The loop bounds each result already.
        return yield* summarized(
            history,
            cut,
            WORK_SUMMARY_PROMPT,
            Number.POSITIVE_INFINITY
        );
    });

/** A summary message of the part before `cut`, written by the model with `prompt`, then the kept messages. */
const summarized = (
    history: ReadonlyArray<Prompt.Message>,
    cut: number,
    prompt: string,
    resultChars: number
) =>
    Effect.gen(function* () {
        const old = history
            .slice(0, cut)
            .map((message) => renderMessage(message, resultChars))
            .join("\n");

        const response = yield* LanguageModel.generateText({
            prompt: Prompt.make([
                { role: "system", content: prompt },
                { role: "user", content: old },
            ]),
        });

        const summary = userMessage(`${SUMMARY_HEADER}\n${response.text}`);

        return [summary, ...history.slice(cut)];
    });
