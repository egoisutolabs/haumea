// What a plugin author reads when a plugin does not load: the place as they wrote it, the names that exist, the
// line of a syntax error, and the length next to its limit. No message shows a library's error.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { pluginFiles } from "../../src/app/home.ts";
import { API } from "../../src/plugins/api.ts";
import { loadPlugins } from "../../src/plugins/load.ts";
import { loadedPlugin, partsLine } from "../../src/plugins/loaded.ts";
import { syntaxFault } from "../../src/plugins/syntax.ts";

const failure = (text: string) => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-messages-"));

    mkdirSync(join(directory, "plugins"));
    writeFileSync(join(directory, "plugins", "a.mjs"), text);

    return Effect.runPromise(
        loadPlugins({
            files: pluginFiles(join(directory, "haumea.json"), []),
            bundled: [],
        }).pipe(Effect.flip)
    ).then((error) => error.message);
};

const parts = (text: string) =>
    failure(`export default (haumea) => haumea.plugin(${text});`);

describe("what a plugin author reads", () => {
    it("lists status, notes, start and models in the line of a plugin that has them", () => {
        const line = partsLine(
            loadedPlugin(
                "rota",
                API.plugin({
                    name: "rota",
                    notes: "The rota changes on Monday.",
                    status: () => Effect.succeed([]),
                    start: Effect.void,
                    models: [
                        {
                            name: "private",
                            url: "https://private.example/v1",
                            model: "m",
                        },
                    ],
                })
            )
        );

        expect(line).toBe("rota: models private; notes; status; start");
    });

    it("names the line and the column of a syntax error, with no error class in front", async () => {
        // Vitest transforms an import itself, so the error of Node's own import stands in here. The command's test
        // (`haumea plugin check`) loads the file as Node does.
        const directory = mkdtempSync(join(tmpdir(), "haumea-syntax-"));
        const file = join(directory, "a.mjs");

        writeFileSync(
            file,
            'const a = 1;\nexport default (haumea) => {\n  return haumea.plugin({ name: "x", tools: [ });\n};\n'
        );

        expect(syntaxFault(file, new SyntaxError("Unexpected token '}'"))).toBe(
            "it has a syntax error at line 3, column 46: Unexpected token '}'"
        );
    });

    it("gives the cause of a failed import without the name of its error class", async () => {
        expect(await failure('throw new Error("broken import");')).toMatch(
            /did not load: broken import$/
        );
    });

    it("lists the hooks for a hook that does not exist, and the parts for a part that does not exist", async () => {
        expect(
            await parts("{ hooks: haumea.hooks({ onToolCall: () => {} }) }")
        ).toContain(
            "`hooks.onToolCall` is not a hook. The hooks are: toolCall, toolResult, activity."
        );
        expect(await parts("{ tool: [] }")).toMatch(
            /`tool` is not a part of a plugin\. The parts are: name, notes, .*tools, hooks, commands/
        );
        expect(
            await parts(
                '{ commands: [haumea.command({ name: "rota", description: "x", run: () => haumea.Effect.void, alias: "r" })] }'
            )
        ).toContain(
            "`commands[0].alias` is not a field of `commands[0]`. The fields are: name, description, run."
        );
    });

    it("never shows the library's own error text", async () => {
        for (const text of [
            "{ hooks: haumea.hooks({ onToolCall: () => {} }) }",
            "{ tools: {} }",
            '{ skills: [{ name: "a", description: "b" }] }',
            '{ agents: [{ name: "Bad Name", description: "b", prompt: "p" }] }',
        ])
            expect(await parts(text)).not.toMatch(
                /SchemaError|Expected no excess property|\n {2}at \[/
            );
    });

    it("names the tool that has no description, and the place of a tool that has no name", async () => {
        expect(
            await parts(
                '{ tools: [haumea.tool({ name: "ping", parameters: haumea.Schema.Struct({}), run: () => haumea.Effect.succeed("pong") })] }'
            )
        ).toContain("the tool ping needs the text `description`");

        const ping =
            'haumea.tool({ name: "ping", description: "Ping.", parameters: haumea.Schema.Struct({}), run: () => haumea.Effect.succeed("pong") })';

        expect(
            await parts(
                `{ tools: [${ping}, haumea.tool({ description: "No name.", parameters: haumea.Schema.Struct({}), run: () => haumea.Effect.succeed("x") })] }`
            )
        ).toContain("`tools[1]` has no `name`");
    });

    it("gives the length and the limit of a skill text, a helper prompt and notes that are too long", async () => {
        expect(
            await parts(
                '{ skills: [{ name: "triage", description: "Triage.", text: "x".repeat(20001) }] }'
            )
        ).toContain(
            "`skills[0].text` has 20001 characters; the limit is 20000."
        );
        expect(
            await parts(
                '{ agents: [{ name: "reader", description: "Reads.", prompt: "x".repeat(8001) }] }'
            )
        ).toContain(
            "`agents[0].prompt` has 8001 characters; the limit is 8000."
        );
        expect(
            await parts('{ name: "facts", notes: "x".repeat(2001) }')
        ).toContain(
            "The notes of the plugin facts have 2001 characters; the limit is 2000."
        );
    });

    it("gives the count and the limit when a setup has too many skills", async () => {
        expect(
            await parts(
                '{ name: "many", skills: Array.from({ length: 65 }, (_, i) => ({ name: "s" + i, description: "d", text: "t" })) }'
            )
        ).toContain(
            "The plugin many brings the setup to 65 skills; the limit is 64."
        );
    });
});
