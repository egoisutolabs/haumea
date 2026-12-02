// @ts-check
// The test of pager.mjs as a home runs it: copy it next to the plugin as `pager.test.mjs`.
import assert from "node:assert/strict";
import { effectTest, loadPlugin, postSource } from "@haumea/core/testing";
import { Effect } from "effect";

const settings = { secret: "s3cret", endpoint: "https://pager.test/replies" };

effectTest(
    "admits an alert only with the shared secret",
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(
            new URL("./pager.mjs", import.meta.url)
        );

        const [kind] = plugin.sources;

        assert.ok(kind);

        const alert = { id: "a-1", room: "ops", text: "Disk is full." };

        assert.equal((yield* postSource(kind, settings, alert)).status, 401);

        const accepted = yield* postSource(kind, settings, alert, {
            headers: { "x-haumea-token": "s3cret" },
        });

        assert.equal(accepted.status, 202, JSON.stringify(accepted.body));
        assert.equal(accepted.admitted[0]?.text, "Disk is full.");
    })
);
