// Tests that live text changes nothing of a run's record: no piece is journaled, and a tool call of a stream runs
// only after the turn ended, through the host's guard.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import type { Prompt } from "effect/ai";
import { newAgentState, run, type LoopHooks } from "../../src/agent/loop.ts";
import { withModel, Llm } from "../../src/llm.ts";
import { lookup } from "../plugin/model-custom-support.ts";
import { completion } from "../plugin/model-support.ts";
import {
    called,
    ending,
    piece,
    streamingEndpoint,
    until,
} from "./text-support.ts";
import { endpointLlm } from "./text-turns.ts";

describe("a run with live text", () => {
    it.live(
        "journals only whole messages, and runs a streamed tool call after the turn, through the guard",
        () =>
            Effect.gen(function* () {
                const endpoint = streamingEndpoint(completion("unused"));
                const { texts, opened, send } = endpoint;
                const context = yield* endpointLlm(endpoint.layer);
                const llm = yield* Llm.pipe(Effect.provideContext(context));
                const journal: Array<Prompt.Message> = [];
                const events: Array<string> = [];

                const hooks: LoopHooks = {
                    beforeToolCall: (call) =>
                        Effect.sync(() => {
                            events.push(`guard ${call.name}`);

                            return { allowed: true, reason: "test" };
                        }),
                    runTool: (call, tool) =>
                        Effect.suspend(() => {
                            events.push(`run ${call.name}`);

                            return tool.run(call.args);
                        }),
                    onMessage: (message) =>
                        Effect.sync(() => {
                            journal.push(message);
                        }),
                };

                const running = yield* Effect.forkChild(
                    run(
                        {
                            system: "Be brief.",
                            tools: [lookup],
                            maxTurns: 3,
                            toolExecution: "sequential",
                            live: { texts, key: "T1" },
                        },
                        hooks,
                        yield* newAgentState(),
                        "Is checkout ok?"
                    ).pipe(withModel(llm.worker))
                );

                yield* until(opened);
                send(
                    piece("I look at checkout."),
                    called("call-1", "lookup", { service: "checkout" })
                );
                yield* until(() => texts.read("T1") === "I look at checkout.");

                // The turn still runs: the Journal has the input only, and no tool was asked for or run.
                expect(journal.map((message) => message.role)).toEqual([
                    "user",
                ]);
                expect(events).toEqual([]);

                send(...ending("tool_calls"));
                yield* until(() => opened(2));

                // The turn ended: the whole answer is one message, and the call passed the guard before it ran.
                expect(events).toEqual(["guard lookup", "run lookup"]);
                expect(journal.map((message) => message.role)).toEqual([
                    "user",
                    "assistant",
                    "tool",
                ]);
                expect(JSON.stringify(journal[1]?.content)).toContain(
                    "I look at checkout."
                );

                send(piece("Checkout is fine."), ...ending());

                const ended = yield* Fiber.join(running);

                expect(ended).toEqual({
                    text: "Checkout is fine.",
                    stop: "answer",
                });
                expect(journal).toHaveLength(4);
                expect(texts.read("T1")).toBeUndefined();
            })
    );
});
