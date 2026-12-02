// Check that schema commands load setup plugins and keep producing JSON after failures.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import { command } from "../src/cli/main.ts";
import { editorValidator } from "../../../packages/core/test/support/editor-schema.ts";

const fixture = (plugin: string, filename = "haumea.json") => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-schema-plugins-"));
    mkdirSync(join(directory, "plugins"));
    writeFileSync(join(directory, "plugins", "source.mjs"), plugin);
    const said: Array<string> = [];

    const context = {
        env: {
            HAUMEA_HOME: directory,
            HAUMEA_CONFIG: join(directory, filename),
        },
        cwd: directory,
        say: (text: string) => said.push(text),
        readSecret: () => Promise.resolve(""),
    };

    const json = (text: string) =>
        Schema.decodeUnknownSync(
            Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))
        )(text);

    return {
        said,
        run: (...words: Array<string>) => command(context, words),
        written: () =>
            json(readFileSync(join(directory, "haumea.schema.json"), "utf8")),
        printed: () => json(said[0] ?? ""),
        configure: (plugins: ReadonlyArray<string>) =>
            writeFileSync(
                join(directory, filename),
                JSON.stringify({ plugins })
            ),
    };
};

const plugin = `export default h => h.source({
    kind: "pager", description: "Pages", settings: h.Schema.Struct({ mode: h.Schema.Literal("loud") })
});`;

const config = (settings: Schema.Json, kind = "pager") => ({
    models: { url: "url", apiKey: "key", worker: "w", assessor: "a" },
    sources: { source: { kind, settings } },
    policy: { mode: "observe", rules: [], sources: {}, tools: [] },
});

afterEach(() => vi.restoreAllMocks());

describe("schema plugin loading", () => {
    it("prints and writes settings of discovered plugins without model secrets", async () => {
        const at = fixture(plugin);
        at.configure([]);
        expect(await at.run("schema")).toBe(0);
        const accepts = editorValidator(at.printed());
        expect(accepts(config({ mode: "loud" }))).toBe(true);
        expect(accepts(config({ mode: "env:MODE" }))).toBe(true);
        expect(accepts(config({ mode: "quiet" }))).toBe(false);
        expect(accepts(config({ mode: "loud", typo: true }))).toBe(false);
        expect(await at.run("schema", "--write")).toBe(0);
        expect(at.written()).toEqual(at.printed());
    });

    it("loads explicitly named plugins from a config with a custom filename", async () => {
        const at = fixture(plugin, "custom.json");
        at.configure(["./plugins/source.mjs"]);
        expect(await at.run("schema", "--write")).toBe(0);
        const accepts = editorValidator(at.written());
        expect(accepts(config({ mode: "quiet" }))).toBe(false);
    });

    it("loads plugins when init writes its schema", async () => {
        const at = fixture(plugin);
        expect(await at.run("init")).toBe(0);
        const accepts = editorValidator(at.written());
        expect(accepts(config({ mode: "quiet" }))).toBe(false);
    });

    for (const failed of [
        "throw new Error('broken plugin')",
        "return h.plugin({ commands: [h.command({ name: 'schema', description: 'Taken', run: () => h.Effect.sync(() => {}) })] })",
    ]) {
        it(`reports plugin failure on stderr and writes bundled schemas: ${failed}`, async () => {
            const warning = vi
                .spyOn(console, "error")
                .mockImplementation(() => {});

            const at = fixture(`export default h => { ${failed}; };`);
            expect(await at.run("schema")).toBe(0);
            const accepts = editorValidator(at.printed());
            expect(accepts(config({ arbitrary: true }))).toBe(true);
            expect(accepts(config({ typo: true }, "console"))).toBe(false);
            expect(warning).toHaveBeenCalledWith(
                expect.stringContaining("writing without them")
            );
            expect(await at.run("schema", "--write")).toBe(0);
            expect(at.written()).toEqual(at.printed());
            expect(await at.run("init")).toBe(0);
            expect(at.written()).toEqual(at.printed());
        });
    }
});
