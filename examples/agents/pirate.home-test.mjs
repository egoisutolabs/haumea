// @ts-check
// The test of pirate.mjs as a home runs it: copy it next to the plugin as `pirate.test.mjs`.
import assert from "node:assert/strict";
import {
    effectTest,
    loadPlugin,
    readNotes,
    readSkill,
    runCommand,
} from "@haumea/core/testing";
import { Effect } from "effect";

effectTest(
    "changes the notes and the skill when the command turns the mode on",
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(
            new URL("./pirate.mjs", import.meta.url)
        );

        assert.equal(yield* readNotes(plugin), "");
        assert.deepEqual(yield* runCommand(plugin, "pirate", ["on"]), [
            "Arrr! Pirate mode is on.",
        ]);
        assert.match(yield* readNotes(plugin), /pirate speak/);
        assert.match(yield* readSkill(plugin, "pirate-speak"), /Arrr!/);
    })
);
