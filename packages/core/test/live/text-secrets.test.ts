// Tests that live text holds the redaction rule: the answering endpoint's own key is never shown.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { userMessage } from "../../src/agent/loop.ts";
import { called, ending, piece, until } from "./text-support.ts";
import { liveSetup, turn } from "./text-turns.ts";

const asked = [userMessage("ping?")];
const setup = liveSetup;

describe("live text and the endpoint's secrets", () => {
    it.live(
        "never shows the endpoint's key, also when it arrives in two pieces",
        () =>
            Effect.gen(function* () {
                const { llm, texts, opened, send } = yield* setup();
                const shown: Array<string> = [];

                const watched = {
                    ...texts,
                    append: (key: string, delta: string) => {
                        texts.append(key, delta);
                        shown.push(texts.read(key) ?? "");
                    },
                };

                const running = yield* Effect.forkChild(
                    turn(llm, asked, watched)
                );

                yield* until(opened);
                send(piece("The key is main-"), piece("key, keep it."));
                yield* until(() => shown.length === 2);
                send(...ending());

                const answer = yield* Fiber.join(running);

                expect(shown.join("\n")).not.toContain("main-key");
                expect(shown[1]).toContain("[redacted:");
                expect(shown[1]).toContain(", keep it.");
                expect(answer.text).not.toContain("main-key");
            })
    );

    it.live(
        "passes a streamed tool call as the model gave it: an id and an argument that hold the key stay",
        () =>
            Effect.gen(function* () {
                const { llm, texts, opened, send } = yield* setup();

                const running = yield* Effect.forkChild(
                    turn(llm, asked, texts)
                );

                yield* until(opened);
                send(
                    piece("I use main-key."),
                    called("call-main-key", "lookup", {
                        service: "main-key",
                    }),
                    ...ending("tool_calls")
                );

                const answer = yield* Fiber.join(running);

                expect(answer.text).toBe("I use [redacted:env:MODEL_KEY].");
                expect(answer.toolCalls[0]).toMatchObject({
                    id: "call-main-key",
                    name: "lookup",
                    params: { service: "main-key" },
                });
            })
    );
});
