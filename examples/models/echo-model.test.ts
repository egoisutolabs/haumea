// The Effect model that streams: the host joins its pieces into one answer and keeps its usage.
import { it } from "@effect/vitest";
import { askModel, loadPlugin } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect } from "vitest";

const file = new URL("./echo-model.ts", import.meta.url);

it.effect(
    "joins the pieces of a streamed answer, and reads the usage of its last piece",
    () =>
        Effect.gen(function* () {
            const plugin = yield* loadPlugin(file);

            expect(
                yield* askModel(plugin, "echo", {
                    messages: [{ role: "user", text: "who is on call" }],
                })
            ).toEqual({
                text: "You said: who is on call",
                toolCalls: [],
                usage: { inputTokens: 4, outputTokens: 6 },
            });
        })
);

it.effect("says what a tool answered", () =>
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(file);

        const answer = yield* askModel(plugin, "echo", {
            messages: [
                {
                    role: "tool",
                    results: [
                        {
                            id: "c1",
                            name: "rota",
                            text: "payments: Alice",
                            isError: false,
                        },
                    ],
                },
            ],
        });

        expect(answer.text).toBe("payments: Alice");
    })
);
