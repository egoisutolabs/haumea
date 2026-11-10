// Where a compaction cuts a history: the limits, and the first message to keep by messages or by tokens.
import type { Prompt } from "effect/ai";
import { estimateTokens } from "./messages.ts";

/** When to compact, and how much of the newest history to keep as it is. */
export interface CompactionLimits {
    /** Compact when the history has more messages than this. */
    readonly maxMessages: number;
    /** Keep about this many of the newest messages as they are. */
    readonly keepMessages: number;
}

/** When a working agent's history is compacted, by tokens (pi's rule), and how much of the newest part stays. */
export interface TokenLimits {
    /** Compact when a request would carry more tokens than this. */
    readonly compactAtTokens: number;
    /** Keep about this many tokens of the newest messages as they are. */
    readonly keepTokens: number;
}

/**
 * The index of the first message to keep, so that at least `keepTokens` of the newest messages stay. The cut is at
 * a user or an assistant message, never at a tool message, so a tool call keeps its result (pi `findCutPoint`).
 * Answers `undefined` when no older part is left to summarize.
 */
export const cutByTokens = (
    history: ReadonlyArray<Prompt.Message>,
    keepTokens: number
): number | undefined => {
    let kept = 0;
    let start = history.length;

    while (start > 0 && kept < keepTokens) {
        start -= 1;
        kept += estimateTokens(history.slice(start, start + 1));
    }

    // A tool message stays with the assistant message that made its calls: the cut moves back to that message, so
    // the newest round is kept whole even when its result alone is over `keepTokens`.
    while (start > 0 && history[start]?.role === "tool") start -= 1;

    // The whole history is the newest part: nothing older is left to summarize.
    return start === 0 ? undefined : start;
};

/**
 * The index of the first message to keep. The cut is at a user message, so that no tool call is
 * separated from its result. Answers `undefined` when the history needs no compaction.
 */
export const cutIndex = (
    history: ReadonlyArray<Prompt.Message>,
    limits: CompactionLimits
): number | undefined => {
    if (history.length <= limits.maxMessages) return undefined;

    for (
        let index = Math.max(1, history.length - limits.keepMessages);
        index < history.length;
        index++
    ) {
        if (history[index]?.role === "user") return index;
    }

    return undefined;
};
