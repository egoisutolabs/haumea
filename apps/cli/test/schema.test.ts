// Tests of `haumea schema`: an editor checks a team's config with the schema of the haumea that is installed.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { configJsonSchema } from "@haumea/core/app/config/json-schema.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { KINDS } from "@haumea/core/sources/catalog.ts";
import { BUNDLED } from "../src/bundled.ts";
import { editorValidator } from "../../../packages/core/test/support/editor-schema.ts";
import { RESERVED } from "../src/cli/host-commands.ts";
import type { Context } from "../src/cli/context.ts";
import { command } from "../src/cli/main.ts";

const plugins = await Effect.runPromise(
    loadPlugins({ files: [], bundled: BUNDLED, reserved: RESERVED })
);

const bundledSchema = configJsonSchema([
    ...KINDS,
    ...plugins.flatMap((plugin) => plugin.sources),
]);

const home = () => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-schema-"));
    const said: Array<string> = [];

    const context: Context = {
        env: { HAUMEA_HOME: directory },
        cwd: directory,
        say: (text) => said.push(text),
        readSecret: () => Promise.resolve(""),
    };

    const json = (name: string) =>
        Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(
            readFileSync(join(directory, name), "utf8")
        );

    return {
        said,
        json,
        run: (...words: ReadonlyArray<string>) => command(context, words),
    };
};

describe("haumea schema", () => {
    it("gives a new home a config that names the schema file next to it", async () => {
        const at = home();

        expect(await at.run("init")).toBe(0);
        expect(at.json("haumea.json")).toMatchObject({
            $schema: "./haumea.schema.json",
        });
        expect(at.json("haumea.schema.json")).toEqual(bundledSchema);
    });

    it("prints the schema, writes it again next to the config, and refuses other words", async () => {
        const at = home();

        expect(await at.run("schema")).toBe(0);
        expect(JSON.parse(at.said.join("\n"))).toEqual(bundledSchema);
        expect(await at.run("schema", "--write")).toBe(0);
        expect(at.json("haumea.schema.json")).toEqual(bundledSchema);
        expect(await at.run("schema", "--nope")).toBe(1);
    });

    it("checks bundled settings and still accepts the example config", () => {
        const accepts = editorValidator(bundledSchema);

        const example = Schema.decodeUnknownSync(
            Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))
        )(
            readFileSync(
                new URL("../../../haumea.example.json", import.meta.url),
                "utf8"
            )
        );

        expect(accepts(example)).toBe(true);

        const config = (settings: Schema.Json) => ({
            ...example,
            sources: { console: { kind: "console", settings } },
        });

        expect(accepts(config({ name: "env:OPERATOR" }))).toBe(true);
        expect(accepts(config({ name: "env?:OPERATOR" }))).toBe(true);
        expect(accepts(config({ naem: "Operator" }))).toBe(false);
        expect(accepts(config({ name: 3 }))).toBe(false);

        const settings = {
            secret: "env:SECRET",
            thread: "build",
            text: "status",
        };

        const webhook = {
            ...example,
            sources: { hook: { kind: "webhook", settings } },
        };

        expect(accepts(webhook)).toBe(true);
        expect(
            accepts({
                ...webhook,
                sources: {
                    hook: {
                        kind: "webhook",
                        settings: { ...settings, typo: true },
                    },
                },
            })
        ).toBe(false);
    });

    it("keeps the schema file of the repository the one of the code", () => {
        const stored: unknown = JSON.parse(
            readFileSync(
                new URL("../../../haumea.schema.json", import.meta.url),
                "utf8"
            )
        );

        // Refresh after a build: node apps/cli/bin/haumea.mjs schema > haumea.schema.json
        expect(stored).toEqual(bundledSchema);
    });
});
