// Tests of what the agent loop does around a model request and a tool result: a failure that can pass is tried again,
// a long result is cut before the history keeps it, and a call with unreadable arguments does not run.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Ref } from "effect";
import { AiError, LanguageModel, Prompt, type Response } from "effect/ai";
import { TestClock } from "effect/testing";
import {
    MODEL_RETRIES,
    newAgentState,
    run,
    type AgentSpec,
    type LoopHooks,
} from "../../src/agent/loop.ts";
import {
    CUT_NOTICE,
    textOutput,
    type AgentTool,
} from "../../src/agent/tool.ts";

type Turn = ReadonlyArray<Response.PartEncoded> | AiError.AiError;

const say = (text: string): Response.PartEncoded => ({ type: "text", text });

const failure = (reason: AiError.AiError["reason"]) =>
    new AiError.AiError({ module: "test", method: "generateText", reason });

const rateLimited = failure(new AiError.RateLimitError({}));

const badKey = failure(new AiError.AuthenticationError({ kind: "InvalidKey" }));

/** A model that gives each request the next turn of the script: an answer, or a failure. */
const scripted = (script: ReadonlyArray<Turn>, requests: Ref.Ref<number>) =>
    LanguageModel.make({
        generateText: () =>
            Effect.gen(function* () {
                const index = yield* Ref.getAndUpdate(requests, (n) => n + 1);
                const turn = script[index] ?? [say("done")];

                return AiError.isAiError(turn)
                    ? yield* Effect.fail(turn)
                    : [...turn];
            }),
        streamText: () => {
            throw new Error("not used");
        },
    });

const setup = (
    script: ReadonlyArray<Turn>,
    tools: ReadonlyArray<AgentTool> = [],
    maxResultChars?: number
) =>
    Effect.gen(function* () {
        const requests = yield* Ref.make(0);
        const results = yield* Ref.make<ReadonlyArray<string>>([]);
        const model = yield* scripted(script, requests);
        const state = yield* newAgentState();

        const unlimited: AgentSpec = {
            system: "You are a test.",
            tools,
            maxTurns: 5,
            toolExecution: "sequential",
        };

        const spec: AgentSpec =
            maxResultChars === undefined
                ? unlimited
                : { ...unlimited, maxResultChars };

        const hooks: LoopHooks = {
            beforeToolCall: () =>
                Effect.succeed({ allowed: true, reason: "test" }),
            runTool: (call, tool) => tool.run(call.args),
            onMessage: (message) =>
                message.role === "tool"
                    ? Ref.update(results, (all) => [
                          ...all,
                          JSON.stringify(message.content),
                      ])
                    : Effect.void,
        };

        const go = run(spec, hooks, state, "go").pipe(
            Effect.provideService(LanguageModel.LanguageModel, model)
        );

        return { go, requests, results };
    });

describe("a model request", () => {
    it.effect("runs again after a failure that can pass, then goes on", () =>
        Effect.gen(function* () {
            const { go, requests } = yield* setup([
                rateLimited,
                rateLimited,
                [say("The answer.")],
            ]);

            const fiber = yield* Effect.forkChild(go);

            // The waits double: 2 seconds, then 4.
            yield* TestClock.adjust("2 seconds");
            expect(yield* Ref.get(requests)).toBe(2);
            yield* TestClock.adjust("4 seconds");

            expect((yield* Fiber.join(fiber)).text).toBe("The answer.");
            expect(yield* Ref.get(requests)).toBe(3);
        })
    );

    it.effect("fails the run when the failure does not pass in time", () =>
        Effect.gen(function* () {
            const { go, requests } = yield* setup(
                Array.from({ length: 10 }, () => rateLimited)
            );

            const fiber = yield* Effect.forkChild(Effect.flip(go));

            yield* TestClock.adjust("5 minutes");

            expect((yield* Fiber.join(fiber)).isRetryable).toBe(true);
            expect(yield* Ref.get(requests)).toBe(1 + MODEL_RETRIES);
        })
    );

    it.effect("does not run again after a failure that cannot pass", () =>
        Effect.gen(function* () {
            const { go, requests } = yield* setup([badKey, [say("never")]]);

            const error = yield* Effect.flip(go);

            expect(error.isRetryable).toBe(false);
            expect(yield* Ref.get(requests)).toBe(1);
        })
    );
});

describe("a tool result", () => {
    const logs: AgentTool = {
        name: "logs",
        description: "Read the logs.",
        parameters: { type: "object", properties: {} },
        readOnlyHint: true,
        run: () => Effect.succeed(textOutput(`START${"x".repeat(50_000)}END`)),
    };

    const readLogs: Response.PartEncoded = {
        type: "tool-call",
        id: "c1",
        name: "logs",
        params: {},
        providerExecuted: false,
    };

    it.effect(
        "is cut in the middle when it is longer than the history keeps, and says so",
        () =>
            Effect.gen(function* () {
                const { go, results } = yield* setup(
                    [[readLogs], [say("read")]],
                    [logs],
                    1000
                );

                yield* go;

                const [kept = ""] = yield* Ref.get(results);

                expect(kept.length).toBeLessThan(2000);
                expect(kept).toContain("START");
                expect(kept).toContain("END");
                expect(kept).toContain("characters cut from the middle");
                expect(kept).toContain(CUT_NOTICE);
            })
    );

    it.effect("stays whole when the agent has no limit, or it is short", () =>
        Effect.gen(function* () {
            const { go, results } = yield* setup(
                [[readLogs], [say("read")]],
                [logs]
            );

            yield* go;

            const [kept = ""] = yield* Ref.get(results);

            expect(kept.length).toBeGreaterThan(50_000);
            expect(kept).not.toContain(CUT_NOTICE);
        })
    );
});

describe("a tool call with arguments the host cannot read", () => {
    it.effect("does not run, and tells the model to call again", () =>
        Effect.gen(function* () {
            const ran = yield* Ref.make(0);

            const build: AgentTool = {
                name: "build",
                description: "Start a build.",
                parameters: { type: "object", properties: {} },
                readOnlyHint: false,
                run: () =>
                    Ref.update(ran, (n) => n + 1).pipe(
                        Effect.as(textOutput("started"))
                    ),
            };

            const { go, results } = yield* setup(
                [
                    [
                        {
                            type: "tool-call",
                            id: "c1",
                            name: "build",
                            // Not an object: a model's cut or broken JSON arrives like this.
                            params: '{"job": "checkout-sta',
                            providerExecuted: false,
                        },
                    ],
                    [say("I will try again.")],
                ],
                [build]
            );

            yield* go;

            expect(yield* Ref.get(ran)).toBe(0);
            expect((yield* Ref.get(results))[0]).toContain(
                'Invalid arguments for tool \\"build\\"'
            );
        })
    );
});

describe("a long history", () => {
    it.effect(
        "is replaced before the next request when the host compacts it",
        () =>
            Effect.gen(function* () {
                const seen = yield* Ref.make<ReadonlyArray<number>>([]);
                const requests = yield* Ref.make(0);
                const state = yield* newAgentState();

                const model = yield* LanguageModel.make({
                    generateText: (options) =>
                        Ref.update(seen, (all) => [
                            ...all,
                            options.prompt.content.length,
                        ]).pipe(
                            Effect.andThen(
                                Ref.getAndUpdate(requests, (n) => n + 1)
                            ),
                            Effect.map((index): Array<Response.PartEncoded> =>
                                index === 0
                                    ? [
                                          {
                                              type: "tool-call",
                                              id: "c1",
                                              name: "note",
                                              params: {},
                                              providerExecuted: false,
                                          },
                                      ]
                                    : [say("done")]
                            )
                        ),
                    streamText: () => {
                        throw new Error("not used");
                    },
                });

                const note: AgentTool = {
                    name: "note",
                    description: "A note.",
                    parameters: { type: "object", properties: {} },
                    readOnlyHint: true,
                    run: () => Effect.succeed(textOutput("noted")),
                };

                const summary = Prompt.makeMessage("user", {
                    content: [Prompt.makePart("text", { text: "summary" })],
                });

                yield* run(
                    {
                        system: "You are a test.",
                        tools: [note],
                        maxTurns: 5,
                        toolExecution: "sequential",
                    },
                    {
                        beforeToolCall: () =>
                            Effect.succeed({ allowed: true, reason: "test" }),
                        runTool: (call, tool) => tool.run(call.args),
                        onMessage: () => Effect.void,
                        // Compact once the history holds the tool round.
                        compact: (history) =>
                            Effect.succeed(
                                history.length >= 3 ? [summary] : undefined
                            ),
                    },
                    state,
                    "go"
                ).pipe(
                    Effect.provideService(LanguageModel.LanguageModel, model)
                );

                // The first request: the system message and the input. The second: the system message and the summary.
                expect(yield* Ref.get(seen)).toEqual([2, 2]);
                expect((yield* Ref.get(state.history))[0]).toEqual(summary);
            })
    );
});
