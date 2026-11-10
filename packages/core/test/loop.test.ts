// Tests of the agent loop with a scripted language model.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Queue, Ref } from "effect";
import { LanguageModel, type Prompt, type Response } from "effect/ai";
import {
    newAgentState,
    run,
    type AgentSpec,
    type LoopHooks,
    type ToolCall,
} from "../src/agent/loop.ts";
import { textOutput, type AgentTool } from "../src/agent/tool.ts";

type Script = ReadonlyArray<ReadonlyArray<Response.PartEncoded>>;

const say = (text: string): Response.PartEncoded => ({ type: "text", text });

const callTool = (
    id: string,
    name: string,
    params: Record<string, string>
): Response.PartEncoded => ({
    type: "tool-call",
    id,
    name,
    params,
    providerExecuted: false,
});

/** A model that answers each request with the next entry of the script, and records each prompt. */
const scripted = (
    script: Script,
    prompts: Ref.Ref<ReadonlyArray<Prompt.Prompt>>
) =>
    Effect.gen(function* () {
        const turn = yield* Ref.make(0);

        return yield* LanguageModel.make({
            generateText: (options) =>
                Effect.gen(function* () {
                    yield* Ref.update(prompts, (all) => [
                        ...all,
                        options.prompt,
                    ]);

                    const index = yield* Ref.getAndUpdate(turn, (n) => n + 1);

                    return [...(script[index] ?? [say("done")])];
                }),
            streamText: () => {
                throw new Error("not used");
            },
        });
    });

const echo: AgentTool = {
    name: "echo",
    description: "Echo the text.",
    parameters: { type: "object", properties: { text: { type: "string" } } },
    readOnlyHint: true,
    run: (args) => Effect.succeed(textOutput(`echo: ${JSON.stringify(args)}`)),
};

const spec: AgentSpec = {
    system: "You are a test.",
    tools: [echo],
    maxTurns: 5,
    toolExecution: "sequential",
};

/** Hooks that allow every call, unless `block` names the tool, and record each message role. */
const hooks = (
    roles: Ref.Ref<ReadonlyArray<string>>,
    block = ""
): LoopHooks => ({
    beforeToolCall: (call: ToolCall) =>
        Effect.succeed({
            allowed: call.name !== block,
            reason: "blocked by test",
        }),
    runTool: (call, tool) => tool.run(call.args),
    onMessage: (message) => Ref.update(roles, (all) => [...all, message.role]),
});

const setup = (script: Script, block = "") =>
    Effect.gen(function* () {
        const prompts = yield* Ref.make<ReadonlyArray<Prompt.Prompt>>([]);
        const roles = yield* Ref.make<ReadonlyArray<string>>([]);
        const model = yield* scripted(script, prompts);
        const state = yield* newAgentState();

        const go = (input: string) =>
            run(spec, hooks(roles, block), state, input).pipe(
                Effect.provideService(LanguageModel.LanguageModel, model)
            );

        return { go, state, prompts, roles };
    });

describe("agent loop", () => {
    it.effect(
        "runs a tool call, gives the result to the model, and ends at the answer",
        () =>
            Effect.gen(function* () {
                const { go, roles, prompts } = yield* setup([
                    [callTool("c1", "echo", { text: "hi" })],
                    [say("The tool said hi.")],
                ]);

                const result = yield* go("say hi");

                expect(result).toEqual({
                    text: "The tool said hi.",
                    stop: "answer",
                });
                expect(yield* Ref.get(roles)).toEqual([
                    "user",
                    "assistant",
                    "tool",
                    "assistant",
                ]);

                const second = (yield* Ref.get(prompts))[1];

                const tool = second?.content.find(
                    (message) => message.role === "tool"
                );

                expect(JSON.stringify(tool)).toContain(
                    'echo: {\\"text\\":\\"hi\\"}'
                );

                // The model reads the call's id in the result, so it can cite it as evidence.
                expect(JSON.stringify(tool)).toContain("[call c1]");
            })
    );

    it.effect(
        "gives a blocked call the reason as an error result, and does not run it",
        () =>
            Effect.gen(function* () {
                const { go, prompts } = yield* setup(
                    [
                        [callTool("c1", "echo", { text: "hi" })],
                        [say("I could not.")],
                    ],
                    "echo"
                );

                yield* go("say hi");

                const second = (yield* Ref.get(prompts))[1];

                const text = JSON.stringify(
                    second?.content.find((message) => message.role === "tool")
                );

                expect(text).toContain("blocked by test");
                expect(text).toContain('"isFailure":true');
                expect(text).not.toContain("echo: ");
            })
    );

    it.effect("puts the system prompt first in every model request", () =>
        Effect.gen(function* () {
            const { go, prompts } = yield* setup([[say("ok")]]);

            yield* go("hello");

            const first = (yield* Ref.get(prompts))[0];

            expect(first?.content[0]?.role).toBe("system");
        })
    );

    it.effect("takes a steered message at the next turn boundary", () =>
        Effect.gen(function* () {
            const { go, state, prompts } = yield* setup([
                [say("first")],
                [say("second")],
            ]);

            yield* Queue.offer(state.steering, { text: "one more thing" });

            const result = yield* go("hello");

            // The steered message joins before the first model turn.
            expect(result.text).toBe("first");
            expect(JSON.stringify((yield* Ref.get(prompts))[0])).toContain(
                "one more thing"
            );
        })
    );

    it.effect("stops at the turn limit", () =>
        Effect.gen(function* () {
            const loopForever = Array.from({ length: 10 }, (_, index) => [
                callTool(`c${index}`, "echo", { text: "again" }),
            ]);

            const { go } = yield* setup(loopForever);

            expect((yield* go("go")).stop).toBe("turn_limit");
        })
    );
});
