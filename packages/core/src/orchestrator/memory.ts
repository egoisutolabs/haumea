// The orchestrator's memory: its transcript in the Journal, repaired after a restart and compacted when it is long.
import { Effect, Ref } from "effect";
import { compact, type CompactionLimits } from "../agent/compaction.ts";
import type { Journal } from "../agent/journal.ts";
import {
    toolResults,
    unansweredCalls,
    userMessage,
    type AgentState,
} from "../agent/loop.ts";
import { errorOutput } from "../agent/tool.ts";

/** The Journal id of the orchestrator's transcript. */
export const ORCHESTRATOR = "orchestrator";

/** The result of a cut call in the orchestrator's transcript, after a restart. Its card waits no more. */
const RESTARTED =
    "interrupted: the host restarted. The card of this call does not wait any more; a new card comes if it is still open.";

/**
 * The stored transcript, for a new start. A crash can cut a tool round: each call without a result gets one,
 * before the next model turn.
 */
export const restored = (journal: Journal["Service"]) =>
    Effect.gen(function* () {
        const stored = yield* journal.transcript(ORCHESTRATOR);
        const cut = unansweredCalls(stored);

        const repair =
            cut.length === 0
                ? []
                : [
                      toolResults(
                          cut,
                          cut.map(() => errorOutput(RESTARTED))
                      ),
                  ];

        yield* Effect.forEach(
            repair,
            (message) => journal.append(ORCHESTRATOR, message),
            { discard: true }
        );

        return [...stored, ...repair];
    });

/** Replace a long history with a summary and its newest messages, in the state and in the Journal. */
export const compactIfLong = (
    journal: Journal["Service"],
    state: AgentState,
    limits: CompactionLimits
) =>
    Effect.gen(function* () {
        const next = yield* compact(yield* Ref.get(state.history), limits);

        if (next === undefined) return;

        yield* Ref.set(state.history, next);
        yield* journal.checkpoint(ORCHESTRATOR, next);
        yield* Effect.logInfo("orchestrator compacted", {
            messages: next.length,
        });
    });

/** Add a notice to the history and the Journal. It starts no turn. */
export const remember = (
    journal: Journal["Service"],
    state: AgentState,
    text: string,
    /** The notices of the Journal's inbox that this entry carries: taken in the same write. */
    takes: ReadonlyArray<string> = []
) =>
    Effect.gen(function* () {
        const entry = userMessage(`[notice] ${text}`);

        yield* Ref.update(state.history, (history) => [...history, entry]);
        yield* journal.append(ORCHESTRATOR, entry, takes);
    });
