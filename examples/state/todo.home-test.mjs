// The test of todo.ts as a home runs it: copy both files into `plugins/`, the test as `todo.test.mjs`.
import assert from "node:assert/strict";
import { effectTest, loadPlugin } from "@haumea/core/testing";
import { Effect } from "effect";

effectTest(
    "loads through the checks of haumea's own loader, with its tools and its command",
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(new URL("./todo.ts", import.meta.url));

        assert.ok(plugin.tools.length > 0);
        assert.ok(plugin.commands.length > 0);
    })
);
