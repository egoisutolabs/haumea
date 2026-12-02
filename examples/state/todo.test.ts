// The Effect todo list: the tool writes the plugin's own store, and the command reads it in another load, as
// another process would.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "@effect/vitest";
import { callTool, loadPlugin, runCommand } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect } from "vitest";

const file = new URL("./todo.ts", import.meta.url);

it.effect(
    "keeps a todo under the call's id, and prints the list from the same data directory",
    () =>
        Effect.gen(function* () {
            const dataRoot = mkdtempSync(join(tmpdir(), "haumea-todo-effect-"));
            const serving = yield* loadPlugin(file, { dataRoot });

            expect(
                (yield* callTool(
                    serving,
                    "todo_add",
                    { text: "Rotate the keys" },
                    "call-1"
                )).text
            ).toBe("Added: Rotate the keys");

            // The same call again replaces its own entry: the list does not grow.
            yield* callTool(
                serving,
                "todo_add",
                { text: "Rotate the keys" },
                "call-1"
            );

            const command = yield* loadPlugin(file, { dataRoot });

            expect(yield* runCommand(command, "todos")).toEqual([
                "1 todos",
                "- Rotate the keys (test-ticket)",
            ]);
        })
);
