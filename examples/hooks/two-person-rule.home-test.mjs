// @ts-check
// The test of two-person-rule.mjs as a home runs it: copy it next to the plugin as `two-person-rule.test.mjs`.
import assert from "node:assert/strict";
import { checkToolCall, effectTest, loadPlugin } from "@haumea/core/testing";
import { Effect } from "effect";

const load = loadPlugin(new URL("./two-person-rule.mjs", import.meta.url), {
    settings: { "two-person-rule": { tools: ["deploy_*", "db_migrate"] } },
});

/** @param {string} tool The tool of the call. */
const call = (tool) => ({
    ticket: { id: "ticket-1", title: "A test" },
    call: { id: "call-1", tool, args: {} },
    tier: /** @type {const} */ ("auto"),
});

effectTest(
    "asks for a second person for the tools the team names, and for no other tool",
    Effect.gen(function* () {
        const plugin = yield* load;
        const verdict = yield* checkToolCall(plugin, call("deploy_production"));

        assert.ok(verdict !== undefined && "confirm" in verdict);
        assert.match(
            verdict.confirm,
            /deploy_production needs a second person/
        );
        assert.equal(
            yield* checkToolCall(plugin, call("logs_search")),
            undefined
        );
    })
);
