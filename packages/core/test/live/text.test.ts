// Tests of live text on an endpoint: a person reads the answer while the model writes it, and the record of the
// turn stays the final response.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { Prompt } from "effect/ai";
import { userMessage } from "../../src/agent/loop.ts";
import { completion } from "../plugin/model-support.ts";
import { ending, piece, until } from "./text-support.ts";
import { liveSetup, turn } from "./text-turns.ts";

const asked = [userMessage("ping?")];

const setup = liveSetup;

describe("live text of an endpoint's model turn", () => {
    it.live(
        "shows the pieces in order while the turn runs, and drops them when it ends",
        () =>
            Effect.gen(function* () {
                const { llm, texts, opened, send } = yield* setup();

                const running = yield* Effect.forkChild(
                    turn(llm, asked, texts)
                );

                yield* until(opened);
                expect(texts.read("T1")).toBe("");

                send(piece("Check"));
                yield* until(() => texts.read("T1") === "Check");
                send(piece("out is "), piece("fine."));
                yield* until(() => texts.read("T1") === "Checkout is fine.");

                send(...ending());

                const answer = yield* Fiber.join(running);

                expect(answer.text).toBe("Checkout is fine.");
                expect(texts.read("T1")).toBeUndefined();
            })
    );

    it.live(
        "gives the same final response as a turn without a stream, and counts its usage one time",
        () =>
            Effect.gen(function* () {
                const { llm, texts, usage, opened, send, bodies } =
                    yield* setup(completion("Checkout is fine."));

                const plain = yield* turn(llm, asked);

                const running = yield* Effect.forkChild(
                    turn(llm, asked, texts)
                );

                yield* until(opened);
                send(piece("Checkout "), piece("is fine."), ...ending());

                const live = yield* Fiber.join(running);

                expect(Prompt.fromResponseParts(live.content)).toEqual(
                    Prompt.fromResponseParts(plain.content)
                );
                expect(live.text).toBe(plain.text);
                expect(live.finishReason).toBe(plain.finishReason);
                expect(live.usage).toEqual(plain.usage);
                expect(bodies).toHaveLength(2);
                expect((yield* usage.snapshot).models.worker).toMatchObject({
                    calls: 2,
                    failed: 0,
                    inputTokens: 22,
                    outputTokens: 6,
                });
            })
    );

    it.live(
        "runs the turn again without a stream when the stream breaks, with the same result and no error",
        () =>
            Effect.gen(function* () {
                const { llm, texts, usage, opened, send, close, bodies } =
                    yield* setup(completion("Checkout is fine."));

                const running = yield* Effect.forkChild(
                    turn(llm, asked, texts)
                );

                yield* until(opened);
                send(piece("Check"));
                yield* until(() => texts.read("T1") === "Check");
                // The stream ends without its finish: the answer is not whole.
                close();

                const answer = yield* Fiber.join(running);

                expect(answer.text).toBe("Checkout is fine.");
                expect(answer.usage.inputTokens.total).toBe(11);
                expect(texts.read("T1")).toBeUndefined();
                expect(bodies).toHaveLength(2);
                expect(bodies[1]).not.toContain('"stream":true');
                expect((yield* usage.snapshot).models.worker).toMatchObject({
                    calls: 1,
                    failed: 0,
                });
            })
    );

    it.effect("does not stream a turn that nobody watches", () =>
        Effect.gen(function* () {
            const { llm, bodies } = yield* setup();

            expect((yield* turn(llm, asked)).text).toBe("pong");
            expect(bodies).toHaveLength(1);
            expect(bodies[0]).not.toContain('"stream":true');
        })
    );
});
