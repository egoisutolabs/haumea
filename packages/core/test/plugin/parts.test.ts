// Tests of the parts of a plugin as the loader takes them: Source kinds, tools, hooks and commands under one name.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { pluginFiles } from "../../src/app/home.ts";
import { loadPlugins } from "../../src/plugins/load.ts";

const ROTA = `
export default (haumea) =>
    haumea.plugin({
        name: "rota",
        sources: [haumea.source({ kind: "rota", description: "The rota.", settings: haumea.anySettings })],
        tools: [
            haumea.tool({
                name: "rota_on_call",
                description: "Who is on call for a team.",
                parameters: haumea.Schema.Struct({ team: haumea.Schema.String }),
                readOnly: true,
                run: ({ team }) => haumea.Effect.sync(() => team + ": alice"),
            }),
        ],
        hooks: haumea.hooks({ toolCall: (event) => haumea.Effect.sync(() => (event.call.tool === "x" ? { deny: "no" } : undefined) )}),
        commands: [haumea.command({ name: "rota", description: "Print the rota.", run: () => haumea.Effect.flatMap(haumea.CurrentCommand, (command) => command.say("alice")) })],
    });
`;

const load = (
    files: Readonly<Record<string, string>>,
    reserved?: ReadonlySet<string>
) => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-parts-"));

    mkdirSync(join(directory, "plugins"));

    for (const [name, text] of Object.entries(files))
        writeFileSync(join(directory, "plugins", name), text);

    return loadPlugins({
        files: pluginFiles(join(directory, "haumea.json"), []),
        bundled: [],
        reserved,
    });
};

const failure = (
    files: Readonly<Record<string, string>>,
    reserved?: ReadonlySet<string>
) =>
    Effect.runPromise(load(files, reserved).pipe(Effect.flip)).then(
        (error) => error.message
    );

describe("the parts of a plugin", () => {
    it("loads the Source kinds, the tools, the hooks and the commands of one plugin under its name", async () => {
        const [rota] = await Effect.runPromise(load({ "rota.mjs": ROTA }));

        expect(rota?.name).toBe("rota");
        expect(rota?.sources.map((kind) => kind.kind)).toEqual(["rota"]);
        expect(rota?.tools.map((tool) => tool.name)).toEqual(["rota_on_call"]);
        expect(rota?.hooks).toHaveLength(1);
        expect(rota?.commands.map((command) => command.name)).toEqual(["rota"]);
    });

    it("names a plugin that only answers Source kinds by its file", async () => {
        const [plain] = await Effect.runPromise(
            load({
                "plain.mjs": `export default (haumea) => haumea.source({ kind: "plain", description: "", settings: haumea.anySettings });`,
            })
        );

        expect(plain?.name).toMatch(/plugins\/plain\.mjs$/);
        expect(plain?.tools).toEqual([]);
    });

    it("stops the start for a tool with the name of a host tool, and for a name that two plugins give", async () => {
        expect(
            await failure({
                "a.mjs": ROTA.replace("rota_on_call", "haumea_report"),
            })
        ).toContain('starts with "haumea_", which is for haumea\'s own tools');
        expect(
            await failure({
                "a.mjs": ROTA.replace("rota_on_call", "Rota.OnCall"),
            })
        ).toContain("must be lower case letters");
        expect(
            await failure({
                "a.mjs": ROTA,
                "b.mjs": ROTA.replaceAll('"rota"', '"other"'),
            })
        ).toContain(
            'The plugin other adds the tool "rota_on_call", which is there already'
        );
    });

    it("stops the start for a plugin that answers nothing, and names it", async () => {
        expect(
            await failure({ "a.mjs": "export default () => undefined;" })
        ).toMatch(/plugins\/a\.mjs did not load: .*must answer a Source kind/s);
    });

    it("stops the start for a part with a missing field, and names the part", async () => {
        const bad = (parts: string) =>
            failure({
                "a.mjs": `export default (haumea) => haumea.plugin(${parts});`,
            });

        expect(
            await bad('{ tools: [{ name: "ping", description: "Ping." }] }')
        ).toContain(
            "`tools[0]` was not made with `haumea.tool({ ... })`. Wrap the object in it"
        );
        expect(
            await bad("{ hooks: haumea.hooks({ onToolCall: () => {} }) }")
        ).toContain("`hooks.onToolCall` is not a hook");
        expect(
            await bad('{ commands: [{ name: "rota", description: "x" }] }')
        ).toContain(
            "`commands[0]` was not made with `haumea.command({ ... })`"
        );
        // A tool that `haumea.tool` made without `run` fails while the plugin loads, not at its first call.
        expect(
            await bad(
                '{ tools: [haumea.tool({ name: "ping", description: "Ping.", parameters: haumea.Schema.Struct({}) })] }'
            )
        ).toContain("the tool ping needs the function `run`");
        expect(await bad("{ tools: {} }")).toContain(
            "`tools` is not valid: expected array"
        );
        expect(
            await failure({ "a.mjs": "export default () => ({});" })
        ).toContain("a Source kind cannot be used: `kind` is missing.");
    });

    it("takes a Source kind that is an object with fields of its own", async () => {
        const [plugin] = await Effect.runPromise(
            load({
                "a.mjs": `class Kind { kind = "own"; description = ""; internal = 1; load() {} }
export default (haumea) => [new Kind(), haumea.plugin({ sources: [new Kind()].map((k) => Object.assign(k, { kind: "other" })) })];`,
            })
        );

        expect(plugin?.sources.map((kind) => kind.kind)).toEqual([
            "own",
            "other",
        ]);
    });

    it("stops the start for a command with the name of one of haumea's own", async () => {
        expect(await failure({ "a.mjs": ROTA }, new Set(["rota"]))).toContain(
            'adds the command "rota", which is there already'
        );
    });
});
