// A test file next to a plugin is for `haumea plugin test`: discovery never loads it as a plugin.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import {
    discoverPlugins,
    isPluginFile,
    PLUGIN_TEST_FILE,
} from "../../src/plugins/files.ts";

it("discovers the plugin files of plugins/ and leaves their test files out", () => {
    const home = fs.mkdtempSync(join(tmpdir(), "haumea-files-"));
    onTestFinished(() => fs.rmSync(home, { recursive: true, force: true }));
    fs.mkdirSync(join(home, "plugins"));

    for (const name of [
        "rota.mjs",
        "rota.test.mjs",
        "pager.ts",
        "pager.test.ts",
        "legacy.js",
        "legacy.test.js",
        "notes.md",
    ])
        fs.writeFileSync(join(home, "plugins", name), "");

    expect(
        discoverPlugins(join(home, "haumea.json"), []).map(
            (entry) => entry.name
        )
    ).toEqual(["legacy", "pager", "rota"]);
});

it("tells a test file from a plugin by its name, and keeps a plugin whose name only holds the word", () => {
    expect(isPluginFile("rota.test.mjs")).toBe(false);
    expect(PLUGIN_TEST_FILE.test("rota.test.ts")).toBe(true);
    // `test.mjs` and `latest.mjs` are plugins: only the `.test.` ending marks a test.
    expect(isPluginFile("test.mjs")).toBe(true);
    expect(isPluginFile("latest.mjs")).toBe(true);
    expect(isPluginFile("rota.test.json")).toBe(false);
});
