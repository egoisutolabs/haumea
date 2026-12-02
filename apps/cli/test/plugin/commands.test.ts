// Plugin commands through the CLI, with real files and an injected package runner.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import type { Context } from "../../src/cli/context.ts";
import { command } from "../../src/cli/main.ts";
import { thisComputer } from "../../src/cli/system.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-plugin-cli-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];

    const run = vi.fn(async () => ({ code: 0, text: "installed" }));

    const context: Context = {
        env: { HAUMEA_CONFIG: file, MARK: "kept" },
        cwd: tmpdir(),
        say: (text) => void said.push(text),
        readSecret: async () => "",
        system: { ...thisComputer(), run },
    };

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(join(dir, "plugins"));
    writeSetup(file, { models: { apiKey: "env:ABSENT" }, plugins: [] });

    return {
        dir,
        file,
        said,
        run,
        cli: (...words: ReadonlyArray<string>) => command(context, words),
        plugin: (text: string) =>
            fs.writeFileSync(join(dir, "plugins", "test.mjs"), text),
    };
};

it("passes words and the command context and lists plugin commands in help", async () => {
    const at = home();

    at.plugin(
        `export default h => h.plugin({name: "rota", commands: [h.command({name: "rota", description: "Show rota", run: (words) => h.Effect.flatMap(h.CurrentCommand, (c) => c.say(JSON.stringify([words, c.env.MARK, c.cwd, c.config])))})]});`
    );
    expect(await at.cli("rota", "today", "--team", "ops")).toBe(0);
    expect(at.said).toContain(
        JSON.stringify([["today", "--team", "ops"], "kept", tmpdir(), at.file])
    );
    expect(await at.cli("help")).toBe(0);
    expect(at.said.join("\n")).toMatch(/Plugin commands:\n.*rota.*Show rota/);
});

it.each([
    "h.Effect.sync(() => { throw Error('broken') })",
    "h.Effect.fail(new Error('broken'))",
    "h.Effect.tryPromise(() => Promise.reject(new Error('broken')))",
])("reports a command failure: %s", async (body) => {
    const at = home();

    at.plugin(
        `export default h => h.plugin({commands: [h.command({name: "rota", description: "", run: () => ${body}})]});`
    );
    expect(await at.cli("rota")).toBe(1);
    expect(at.said).toEqual(["broken"]);
});

it.each([
    "throw new Error('cannot load')",
    "return h.plugin({commands: [h.command({name: 'help', description: '', run: () => h.Effect.sync(() => {})})]})",
])("keeps help available after a plugin load failure: %s", async (body) => {
    const at = home();

    at.plugin(`export default h => {${body}};`);
    expect(await at.cli("plugin", "list")).toBe(1);
    expect(await at.cli("rota")).toBe(1);
    expect(await at.cli("help")).toBe(0);
    expect(at.said.join("\n")).toContain("haumea init");
    expect(at.said.join("\n")).toContain("Plugin commands could not load:");
    expect(at.said.join("\n")).toMatch(/cannot load|there already/);
});
