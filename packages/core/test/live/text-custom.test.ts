// Tests of the live text store, and of a custom plugin model that shows its text through `onText`.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { LIVE_TEXT_CHARS, liveTexts } from "../../src/agent/live-text.ts";
import { userMessage } from "../../src/agent/loop.ts";
import { modelTurn, toolkitOf } from "../../src/agent/model-request.ts";
import { Llm, withModel } from "../../src/llm.ts";
import type { BoundModelRequest } from "../../src/plugins/models.ts";
import { customLlm, lookup } from "../plugin/model-custom-support.ts";
import { until } from "./text-support.ts";

describe("the live text store", () => {
    it("keeps the newest characters of a turn only, and nothing outside a turn", () => {
        const texts = liveTexts();

        texts.append("T1", "too early");
        expect(texts.read("T1")).toBeUndefined();

        texts.begin("T1");
        texts.append("T1", "a".repeat(LIVE_TEXT_CHARS));
        texts.append("T1", "the end");

        expect(texts.read("T1")).toHaveLength(LIVE_TEXT_CHARS);
        expect(texts.read("T1")?.endsWith("athe end")).toBe(true);
        expect(texts.read("T2")).toBeUndefined();

        texts.end("T1");
        expect(texts.read("T1")).toBeUndefined();
    });
});

describe("a custom plugin model with `onText`", () => {
    it.live(
        "shows the text it gives while it works, and its answer is still what `generate` gives back",
        () =>
            Effect.gen(function* () {
                const texts = liveTexts();
                let answer: (text: string) => void = () => undefined;
                let late: BoundModelRequest["onText"];
                let requests = 0;

                const context = yield* customLlm((request) => {
                    late = request.onText;
                    requests += 1;
                    request.onText?.("Check");
                    request.onText?.("out…");

                    return Effect.promise(
                        () =>
                            new Promise<{ text: string }>((resolve) => {
                                answer = (text) => resolve({ text });
                            })
                    );
                });

                const llm = yield* Llm.pipe(Effect.provideContext(context));

                const turn = (live: boolean) =>
                    modelTurn(
                        {
                            system: "Be brief.",
                            tools: [lookup],
                            maxTurns: 1,
                            toolExecution: "sequential",
                            live: live ? { texts, key: "T1" } : undefined,
                        },
                        toolkitOf([lookup]),
                        [userMessage("Is checkout ok?")],
                        1
                    ).pipe(withModel(llm.worker));

                const running = yield* Effect.forkChild(turn(true));

                yield* until(() => texts.read("T1") === "Checkout…");
                answer("Checkout is fine.");

                expect((yield* Fiber.join(running)).text).toBe(
                    "Checkout is fine."
                );
                expect(texts.read("T1")).toBeUndefined();

                // A piece that comes after the turn is dropped.
                late?.("too late");
                expect(texts.read("T1")).toBeUndefined();

                // Nobody watches: `onText` is still there to call, and it keeps nothing.
                const quiet = yield* Effect.forkChild(turn(false));

                yield* until(() => requests === 2);
                answer("Still fine.");
                expect((yield* Fiber.join(quiet)).text).toBe("Still fine.");
                expect(texts.read("T1")).toBeUndefined();
            })
    );
});
