// Verify disabled origins stay on disk and never execute through CLI or runtime discovery.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { Effect } from "effect";
import { located } from "@haumea/core/app/home.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { plugin } from "../../src/cli/plugin.ts";
import { pluginCommand } from "../../src/cli/plugin/load.ts";
import { readSetup, writeSetup } from "../../src/cli/setup-file.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-activation-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
    };

    const cli = (...words: Array<string>) => plugin(context, words, new Set());
    fs.mkdirSync(join(dir, "plugins"));
    writeSetup(file, {});
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return { dir, file, said, context, cli };
};

it("keeps a file's declared name when disabling it and restores its commands on enable", async () => {
    const at = home();
    const file = join(at.dir, "plugins", "different.mjs");
    fs.writeFileSync(
        file,
        'export default h => h.plugin({name:"rota", commands:[h.command({name:"rota",description:"show rota",run:(_)=>h.Effect.flatMap(h.CurrentCommand,c=>c.say("called"))})]});'
    );
    await at.cli("disable", "rota");
    expect(readSetup(at.file)).toEqual({
        disabledPlugins: [{ name: "rota", origin: file }],
    });
    expect(fs.existsSync(file)).toBe(true);
    expect(await pluginCommand(at.context, "rota", [])).toBe(false);
    await at.cli("list", "--json");
    expect(JSON.parse(at.said.at(-1) ?? "").plugins).toContainEqual(
        expect.objectContaining({
            name: "rota",
            disabled: true,
            origin: { kind: "file", path: file },
        })
    );
    await at.cli("disable", "rota");
    expect(at.said.at(-1)).toContain("already disabled");
    await at.cli("enable", "rota");
    expect(await pluginCommand(at.context, "rota", [])).toBe(true);
    expect(at.said.at(-1)).toBe("called");
});

it("never imports a disabled file, including when the runtime locates the config", async () => {
    const at = home();
    const bad = join(at.dir, "plugins", "bad.mjs");
    fs.writeFileSync(bad, 'throw new Error("must not execute");');
    writeSetup(at.file, {
        plugins: ["./plugins/bad.mjs", "missing-package"],
        disabledPlugins: [
            { name: "bad", origin: bad },
            { name: "missing", origin: "missing-package" },
        ],
    });

    const config = located(
        {
            models: {
                url: "http://localhost",
                apiKey: "test",
                worker: "w",
                assessor: "a",
            },
            sources: {},
            policy: { mode: "observe", rules: [], sources: {}, tools: [] },
        },
        at.file
    );

    expect(config.plugins).toEqual([]);
    expect(
        await Effect.runPromise(loadPlugins({ files: config.plugins ?? [] }))
    ).toEqual([]);
    await at.cli("list");
    expect(at.said.join("\n")).toContain("bad: disabled");
    expect(at.said.join("\n")).toContain("missing: disabled");
    await at.cli("enable", "missing");
    expect(readSetup(at.file)?.["disabledPlugins"]).toEqual([
        { name: "bad", origin: bad },
    ]);
});

it("explains why bundled plugins cannot be disabled and refuses unknown names", async () => {
    const at = home();
    await expect(at.cli("disable", "@haumea/github")).rejects.toThrow(
        /bundled.*Source instances/
    );
    await expect(at.cli("disable", "absent")).rejects.toThrow(
        "No plugin absent"
    );
    expect(readSetup(at.file)).toEqual({});
});
