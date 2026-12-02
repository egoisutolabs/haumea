// @ts-check
// The test of hello.mjs as a home runs it: copy it next to the plugin as `hello.test.mjs`, then
// `haumea plugin test hello`. It uses Node's own test runner through `effectTest`, and nothing is installed.
import assert from "node:assert/strict";
import { effectTest, loadPlugin, runCommand } from "@haumea/core/testing";
import { Effect } from "effect";

const load = loadPlugin(new URL("./hello.mjs", import.meta.url));

effectTest(
    "greets a named person or the team when no words follow the command",
    Effect.gen(function* () {
        const plugin = yield* load;

        assert.deepEqual(
            yield* runCommand(plugin, "hello", ["Alice", "Smith"]),
            ["Hello, Alice Smith!"]
        );
        assert.deepEqual(yield* runCommand(plugin, "hello"), ["Hello, team!"]);
    })
);
