// The test of echo-model.ts as a home runs it: copy both files into `plugins/`, the test as `echo-model.test.mjs`.
import assert from "node:assert/strict";
import { askModel, effectTest, loadPlugin } from "@haumea/core/testing";
import { Effect } from "effect";

effectTest(
    "answers through the model as the host asks it",
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(
            new URL("./echo-model.ts", import.meta.url)
        );

        const [model] = plugin.models ?? [];

        assert.ok(model);

        const answer = yield* askModel(plugin, model.name, {
            messages: [{ role: "user", text: "ping" }],
        });

        assert.equal(typeof answer.text, "string");
        assert.notEqual(answer.text, "");
    })
);
