// Test the command's printed output without starting the CLI, under Vitest: `it.effect` runs a test's Effect, and
// `run` gives one to a plain `await`. `hello.home-test.mjs` is the same test as a home's `haumea plugin test` runs it.
import { it } from "@effect/vitest";
import { loadPlugin, run, runCommand } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect } from "vitest";

const file = new URL("./hello.mjs", import.meta.url);

it.effect(
    "greets a named person or the team when no words follow the command",
    () =>
        Effect.gen(function* () {
            const plugin = yield* loadPlugin(file);

            expect(
                yield* runCommand(plugin, "hello", ["Alice", "Smith"])
            ).toEqual(["Hello, Alice Smith!"]);
            expect(yield* runCommand(plugin, "hello")).toEqual([
                "Hello, team!",
            ]);
        })
);

it("greets with a plain await, through `run`", async () => {
    const plugin = await run(loadPlugin(file));

    expect(await run(runCommand(plugin, "hello", ["Alice"]))).toEqual([
        "Hello, Alice!",
    ]);
});
