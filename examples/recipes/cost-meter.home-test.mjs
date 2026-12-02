// @ts-check
// The test of cost-meter.mjs as a home runs it: copy it next to the plugin as `cost-meter.test.mjs`.
import assert from "node:assert/strict";
import {
    effectTest,
    guardToolCall,
    loadPlugin,
    renderPanel,
} from "@haumea/core/testing";
import { Effect } from "effect";

effectTest(
    "counts a call that ran, and shows it on the panel",
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(
            new URL("./cost-meter.mjs", import.meta.url)
        );

        // A stand-in tool takes the place of a tool of another plugin: the hook hears of its call.
        yield* guardToolCall(plugin, {
            policy: { tools: [{ tool: "deploy", tier: "auto" }] },
            tool: "deploy",
            args: {},
            tools: [{ name: "deploy" }],
        });

        const [total] = yield* renderPanel(plugin, "calls");

        assert.deepEqual(total, {
            kind: "text",
            text: "1 calls since the start.",
        });
    })
);
