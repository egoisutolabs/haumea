// @ts-check
// The test of on-call.mjs as a home runs it: copy it next to the plugin as `on-call.test.mjs`, then
// `haumea plugin test on-call`.
import assert from "node:assert/strict";
import {
    callTool,
    effectTest,
    guardToolCall,
    loadPlugin,
} from "@haumea/core/testing";
import { Effect } from "effect";

const load = loadPlugin(new URL("./on-call.mjs", import.meta.url));

effectTest(
    "finds the person on call, and answers an error the agent can read for a team without a rota",
    Effect.gen(function* () {
        const plugin = yield* load;

        assert.equal(
            (yield* callTool(plugin, "on_call_lookup", { team: "payments" }))
                .text,
            "payments: Alice"
        );

        const missing = yield* callTool(plugin, "on_call_lookup", {
            team: "search",
        });

        assert.equal(missing.isError, true);
        assert.equal(missing.text, "No rota for search.");
    })
);

effectTest(
    "runs only when the Policy has a rule for the tool",
    Effect.gen(function* () {
        const plugin = yield* load;
        const call = { tool: "on_call_lookup", args: { team: "platform" } };

        assert.equal(
            (yield* guardToolCall(plugin, { ...call, policy: { tools: [] } }))
                .tier,
            "deny"
        );
        assert.equal(
            (yield* guardToolCall(plugin, {
                ...call,
                policy: { tools: [{ tool: "on_call_lookup", tier: "read" }] },
            })).output?.text,
            "platform: Sam"
        );
    })
);
