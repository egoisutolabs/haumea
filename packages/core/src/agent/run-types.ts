// What a run of the agent loop takes and gives: the spec, the host's hooks, the state, and the end of a run.
import { Effect, Queue, Ref } from "effect";
import type { Prompt } from "effect/ai";
import type { AgentTool, ToolArgs, ToolOutput } from "./tool.ts";

/** One tool call of the model, with decoded arguments. */
export interface ToolCall {
    readonly id: string;
    readonly name: string;
    readonly args: typeof ToolArgs.Type;
}

/** The verdict of `beforeToolCall`. A blocked call gives the model `reason` as an error result. */
export interface CallVerdict {
    readonly allowed: boolean;
    readonly reason: string;
}

/** The points where the host takes part in a run. */
export interface LoopHooks {
    /** Decide whether a tool call may run, such as by the Policy's tool tiers. */
    readonly beforeToolCall: (
        call: ToolCall,
        tool: AgentTool
    ) => Effect.Effect<CallVerdict>;
    /** Run an allowed tool call. The host wraps it, such as with a journal of intents and outcomes. */
    readonly runTool: (
        call: ToolCall,
        tool: AgentTool
    ) => Effect.Effect<ToolOutput>;
    /**
     * A message joined the history. The loop goes on only after this Effect ends. `inputIds` are the host's
     * Inputs that the message carries: the host marks them as taken in the same write as the message.
     */
    readonly onMessage: (
        message: Prompt.Message,
        inputIds: ReadonlyArray<string>
    ) => Effect.Effect<void>;
    /**
     * Before each model request: the host may replace a long history with a shorter one, such as a summary and
     * the newest messages. `tokens` is about what the request would carry. `undefined` keeps the history.
     */
    readonly compact?: (
        history: ReadonlyArray<Prompt.Message>,
        tokens: number
    ) => Effect.Effect<ReadonlyArray<Prompt.Message> | undefined>;
}

/** What one agent runs with. */
export interface AgentSpec {
    readonly system: string;
    readonly tools: ReadonlyArray<AgentTool>;
    /** The most model turns in one run. */
    readonly maxTurns: number;
    /** `sequential` runs one tool call at a time, in the order of the model. */
    readonly toolExecution: "parallel" | "sequential";
    /** The most characters of one tool result that the history keeps. Without it, a result stays whole. */
    readonly maxResultChars?: number;
}

/** A message for the next turn boundary, with the host's Inputs it carries. */
export interface Steer {
    readonly text: string;
    readonly inputIds?: ReadonlyArray<string>;
}

/**
 * The state of one agent: its history, and the messages that wait for the next turn boundary.
 * A message offered to `steering` during a run joins the run before the next model turn.
 */
export interface AgentState {
    readonly history: Ref.Ref<ReadonlyArray<Prompt.Message>>;
    readonly steering: Queue.Queue<Steer>;
}

/** Why a run stopped. */
export type StopReason = "answer" | "terminated" | "turn_limit";

/** The end of a run. */
export interface RunResult {
    readonly text: string;
    readonly stop: StopReason;
}

/** Make an empty agent state, or one that continues a stored history. */
export const newAgentState = (history: ReadonlyArray<Prompt.Message> = []) =>
    Effect.gen(function* () {
        return {
            history: yield* Ref.make(history),
            steering: yield* Queue.unbounded<Steer>(),
        };
    });
