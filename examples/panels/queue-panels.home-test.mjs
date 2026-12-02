// @ts-check
// The test of queue-panels.mjs as a home runs it: copy it next to the plugin as `queue-panels.test.mjs`.
import assert from "node:assert/strict";
import {
    effectTest,
    loadPlugin,
    readStatus,
    renderPanel,
} from "@haumea/core/testing";
import { Effect } from "effect";

effectTest(
    "renders the panel and the status as the dashboard gets them",
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(
            new URL("./queue-panels.mjs", import.meta.url)
        );

        assert.deepEqual(yield* readStatus(plugin), [
            { label: "Queue", value: "Ready" },
        ]);

        const blocks = yield* renderPanel(plugin, "queue");

        assert.equal(blocks.length, 5);
        assert.deepEqual(blocks[0], {
            kind: "text",
            text: "The queue accepts work.",
        });
    })
);
