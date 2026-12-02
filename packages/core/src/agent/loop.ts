// The agent loop: model turns and tool rounds, in Effect. A port of the design of pi-agent-core's loop.
import { Effect, Option, Queue, Ref, Schema } from "effect";
import { AiError, LanguageModel, Prompt } from "effect/ai";
import type { LiveTarget } from "./live-text.ts";
import { modelTurn, toolkitOf } from "./model-request.ts";
import {
    type AgentTool,
    capped,
    errorOutput,
    ToolArgs,
    type ToolOutput,
} from "./tool.ts";

export { MODEL_RETRIES, MODEL_TIMEOUT } from "./model-request.ts";

// What a run of the agent loop takes and gives: the spec, the host's hooks, the state, and the end of a run.

/** One tool call of the model, with decoded arguments. */
export interface ToolCall {
    readonly id: string;
    readonly name: string;
    readonly args: typeof ToolArgs.Type;
}

/** What `beforeToolCall` answers: the call may run, or not. A blocked call gives the model `reason` as an error result. */
export interface CallPermission {
    readonly allowed: boolean;
    readonly reason: string;
}

/** The points where the host takes part in a run. */
export interface LoopHooks {
    /** Decide whether a tool call may run, such as by the Policy's tool tiers. */
    readonly beforeToolCall: (
        call: ToolCall,
        tool: AgentTool
    ) => Effect.Effect<CallPermission>;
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
    /**
     * Whether the host's records hold a call of this agent under the id already, such as an intent of a turn
     * that a compaction took out of the history. The loop gives such a call of a new answer another id
     * (`uniqueCallIds`). Without it, only the history is asked.
     */
    readonly callIdTaken?: (id: string) => Effect.Effect<boolean>;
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
    /** Where the text of a model turn shows while the model writes it. Without it, nothing is shown. */
    readonly live?: LiveTarget | undefined;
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

// The messages of a history as the loop makes and reads them: an input, the results of a round, the calls a crash cut.

/** The user message of one input text. */
export const userMessage = (text: string): Prompt.Message =>
    Prompt.makeMessage("user", {
        content: [Prompt.makePart("text", { text })],
    });

/** About how many tokens a history is: its characters by four (pi's estimate, for when no usage is known). */
export const estimateTokens = (
    history: ReadonlyArray<Prompt.Message>
): number =>
    Math.ceil(
        history.reduce(
            (chars, message) => chars + JSON.stringify(message.content).length,
            0
        ) / 4
    );

/** The arguments of a tool call, when they are one JSON object. */
export const decodeArgs = Schema.decodeUnknownOption(ToolArgs);

/** The tool message that carries the results of one round, in the order of the calls. */
export const toolResults = (
    calls: ReadonlyArray<ToolCall>,
    outputs: ReadonlyArray<ToolOutput>
): Prompt.Message =>
    Prompt.makeMessage("tool", {
        content: calls.map((call, index) => {
            const output = outputs[index] ?? errorOutput("No result.");

            return Prompt.makePart("tool-result", {
                id: call.id,
                name: call.name,
                isFailure: output.isError,
                // The model sees the id only as text, so it can cite the call as evidence in a Report.
                result: `[call ${call.id}]\n${output.text}`,
                providerExecuted: false,
            });
        }),
    });

/**
 * The tool calls in a history that have no result after them, in order. A crash can leave them. A result answers
 * the oldest open call of its id: in a history of before the host made the ids (`uniqueCallIds`), a call whose id
 * an earlier turn used, and answered, is still a call without a result.
 */
export const unansweredCalls = (
    history: ReadonlyArray<Prompt.Message>
): ReadonlyArray<ToolCall> => {
    let open: Array<ToolCall> = [];

    for (const message of history) {
        if (message.role === "tool") {
            for (const part of message.content) {
                if (part.type !== "tool-result") continue;

                const answered = open.findIndex((call) => call.id === part.id);

                if (answered >= 0)
                    open = open.filter((_, index) => index !== answered);
            }
        }

        if (message.role === "assistant") {
            for (const part of message.content) {
                if (part.type !== "tool-call") continue;

                open.push({
                    id: part.id,
                    name: part.name,
                    args: Option.getOrElse(decodeArgs(part.params), () => ({})),
                });
            }
        }
    }

    return open;
};

/** The ids of the tool calls and results in a history. */
export const callIdsOf = (
    history: ReadonlyArray<Prompt.Message>
): ReadonlySet<string> =>
    new Set(
        history.flatMap((message) =>
            message.role === "assistant" || message.role === "tool"
                ? message.content.flatMap((part) =>
                      part.type === "tool-call" || part.type === "tool-result"
                          ? [part.id]
                          : []
                  )
                : []
        )
    );

/**
 * Make the ids of the calls of one answer the host's own: an id is used one time by an agent. The identity of a
 * call is the host's to make, because every record of the call hangs off it (its intent and outcome in the
 * Journal, its Approval, the evidence that cites it), and a model provider may send an id a second time: some
 * number the calls of each answer from the start (`call_0`, `call_1`). A call whose id is free keeps it; one
 * whose id is taken gets it with a counter (`call_0_2`). The answer joins the history with these ids, so the model
 * reads, and cites, the id that the host's records have. A call that the provider ran itself keeps its id: its
 * result in the same answer names it.
 */
export const uniqueCallIds = <Part extends { readonly type: string }>(
    parts: ReadonlyArray<Part>,
    taken: (id: string) => Effect.Effect<boolean>
): Effect.Effect<Array<Part>> =>
    Effect.gen(function* () {
        const given = new Set<string>();
        const unique: Array<Part> = [];

        for (const part of parts) {
            if (!isOwnCall(part)) {
                unique.push(part);
                continue;
            }

            let id = part.id;

            for (let count = 2; given.has(id) || (yield* taken(id)); count++)
                id = `${part.id}_${count}`;

            given.add(id);
            unique.push(id === part.id ? part : { ...part, id });
        }

        return unique;
    });

/** A tool call of an answer that the host runs. */
const isOwnCall = (part: {
    readonly type: string;
}): part is { readonly type: "tool-call"; readonly id: string } =>
    part.type === "tool-call" &&
    "id" in part &&
    typeof part.id === "string" &&
    !("providerExecuted" in part && part.providerExecuted === true);

// One tool call of a round: an unreadable or unknown call gets an error result, an allowed one runs, a long result is cut.

/** The result of a call whose arguments the host could not read. The call does not run. */
export const invalidArguments = (name: string): string =>
    `Invalid arguments for tool "${name}": the arguments must be one JSON object. The call did not run. Call the tool again with valid arguments.`;

/** A tool call as the model's answer carries it, before its arguments are decoded. */
interface CalledPart {
    readonly id: string;
    readonly name: string;
    readonly params: unknown;
}

/** The tool rounds of one run: read the calls of an answer, then run them as the spec says. */
export const toolRounds = (spec: AgentSpec, hooks: LoopHooks) => {
    const byName = new Map(spec.tools.map((tool) => [tool.name, tool]));
    // The arguments of a call that did not decode: the call gets an error result and does not run.
    const invalid = new Set<string>();

    const kept = (output: ToolOutput): ToolOutput =>
        spec.maxResultChars === undefined
            ? output
            : capped(output, spec.maxResultChars);

    const execute = (call: ToolCall): Effect.Effect<ToolOutput> => {
        if (invalid.has(call.id))
            return Effect.succeed(errorOutput(invalidArguments(call.name)));

        const tool = byName.get(call.name);

        if (tool === undefined)
            return Effect.succeed(errorOutput(`Unknown tool ${call.name}.`));

        return hooks.beforeToolCall(call, tool).pipe(
            Effect.flatMap((permission) =>
                permission.allowed
                    ? hooks.runTool(call, tool)
                    : Effect.succeed(errorOutput(permission.reason))
            ),
            Effect.map(kept)
        );
    };

    return {
        /** The calls of one answer, with decoded arguments. */
        read: (parts: ReadonlyArray<CalledPart>) =>
            parts.map((part): ToolCall => {
                const args = decodeArgs(part.params);

                if (Option.isNone(args)) invalid.add(part.id);

                return {
                    id: part.id,
                    name: part.name,
                    args: Option.getOrElse(args, () => ({})),
                };
            }),
        /** The results of one round, in the order of the calls. */
        run: (calls: ReadonlyArray<ToolCall>) =>
            Effect.forEach(calls, execute, {
                concurrency:
                    spec.toolExecution === "parallel" ? "unbounded" : 1,
            }),
    };
};

/**
 * Run the agent on `input` until the model answers without a tool call, every result of a round
 * asks to terminate, or the run reaches `maxTurns`.
 */
export const run = (
    spec: AgentSpec,
    hooks: LoopHooks,
    state: AgentState,
    input: string,
    inputIds: ReadonlyArray<string> = []
): Effect.Effect<RunResult, AiError.AiError, LanguageModel.LanguageModel> =>
    Effect.gen(function* () {
        const toolkit = toolkitOf(spec.tools);

        const append = (
            message: Prompt.Message,
            carried: ReadonlyArray<string> = []
        ) =>
            Ref.update(state.history, (history) => [...history, message]).pipe(
                Effect.andThen(hooks.onMessage(message, carried))
            );

        // A turn boundary: messages steered in during the turn join the history now.
        const takeSteering = Effect.gen(function* () {
            const waiting = yield* Queue.clear(state.steering);

            yield* Effect.forEach(
                waiting,
                (steer) =>
                    append(userMessage(steer.text), steer.inputIds ?? []),
                {
                    discard: true,
                }
            );

            return waiting.length;
        });

        const rounds = toolRounds(spec, hooks);

        yield* append(userMessage(input), inputIds);

        let text = "";
        // What the last request carried and answered, as the provider counted it.
        let counted = 0;

        // The history of the next request. A long one is compacted first, when the host does that.
        const prepared = Effect.gen(function* () {
            const history = yield* Ref.get(state.history);

            if (hooks.compact === undefined) return history;

            const shorter = yield* hooks.compact(
                history,
                Math.max(counted, estimateTokens(history))
            );

            if (shorter === undefined) return history;

            yield* Ref.set(state.history, shorter);
            counted = 0;

            return shorter;
        });

        for (let turn = 0; turn < spec.maxTurns; turn++) {
            yield* takeSteering;

            const history = yield* prepared;

            const response = yield* modelTurn(spec, toolkit, history, turn);

            // The ids of the answer's calls become the host's own before anything records the answer.
            const known = callIdsOf(history);

            const content = yield* uniqueCallIds(response.content, (id) =>
                known.has(id)
                    ? Effect.succeed(true)
                    : (hooks.callIdTaken?.(id) ?? Effect.succeed(false))
            );

            yield* Effect.forEach(
                Prompt.fromResponseParts(content).content,
                (message) => append(message),
                {
                    discard: true,
                }
            );
            text = response.text;
            counted =
                (response.usage.inputTokens.total ?? 0) +
                (response.usage.outputTokens.total ?? 0);

            const calls = rounds.read(
                content.filter((part) => part.type === "tool-call")
            );

            if (calls.length === 0) {
                // A message steered in after the answer starts another turn.
                if ((yield* Queue.size(state.steering)) > 0) continue;

                return { text, stop: "answer" };
            }

            const outputs = yield* rounds.run(calls);

            yield* append(toolResults(calls, outputs));

            if (outputs.every((output) => output.terminate))
                return { text, stop: "terminated" };
        }

        return { text, stop: "turn_limit" };
    });
