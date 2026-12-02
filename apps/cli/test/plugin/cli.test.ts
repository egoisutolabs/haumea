// Plugin commands through the CLI, with real files and an injected package runner.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { unconfiguredFiles } from "@haumea/core/plugins/trust/runtime.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { BUNDLED } from "../../src/bundled.ts";
import type { Context } from "../../src/cli/context.ts";
import { command } from "../../src/cli/main.ts";
import { thisComputer } from "../../src/cli/system.ts";
import { readSetup, writeSetup } from "../../src/cli/setup-file.ts";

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

it.each([
    "",
    "--tool",
    "--source",
    "--hook",
    "--command",
    "--tool --source --hook --command",
])("writes a loadable starter with parts selected by '%s'", async (flags) => {
    const at = home();

    const selected = flags.split(" ").filter(Boolean);

    expect(await at.cli("plugin", "new", "rota", ...selected)).toBe(0);

    const file = join(at.dir, "plugins", "rota.mjs");

    const [loaded] = await Effect.runPromise(
        loadPlugins({ files: unconfiguredFiles([file]) })
    );

    const text = fs.readFileSync(file, "utf8");

    expect(text).toMatch(/^\/\/ @ts-check\n[\s\S]*@param.*Api.*haumea/);
    const parts = flags || "--source --tool";

    expect(loaded?.sources).toHaveLength(Number(parts.includes("--source")));
    expect(loaded?.tools).toHaveLength(Number(parts.includes("--tool")));
    expect(loaded?.hooks).toHaveLength(Number(parts.includes("--hook")));
    expect(loaded?.commands).toHaveLength(Number(parts.includes("--command")));
    expect(await at.cli("plugin", "new", "rota", "--hook")).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe(text);
    expect(at.said).toContain(
        `The file ${file} already exists. It was not changed.`
    );
    expect(await at.cli("plugin", "new", "../escape")).toBe(1);
    expect(await at.cli("plugin", "list")).toBe(0);

    for (const bundled of BUNDLED)
        expect(at.said.join("\n")).toContain(bundled.name);
});

it("adds and removes package names, preserving the config when npm fails", async () => {
    const at = home();

    at.run.mockImplementation(async () => {
        const target = join(at.dir, "node_modules", "@team/rota");
        fs.mkdirSync(target, { recursive: true });
        fs.writeFileSync(join(target, "package.json"), '{"version":"2.3.4"}');
        writeSetup(join(at.dir, "package.json"), {
            dependencies: { "@team/rota": "2.3.4" },
        });

        return { code: 0, text: "installed" };
    });
    const initial = { plugins: ["./keep.mjs"], secret: "env:ABSENT" };

    writeSetup(at.file, initial);

    expect(await at.cli("plugin", "add", "@team/rota@2")).toBe(0);
    expect(await at.cli("plugin", "add", "@team/rota@2")).toBe(1);
    expect(at.run).toHaveBeenCalledTimes(1);
    expect(at.said).toContain(
        "The package @team/rota is already in the config."
    );
    expect(at.run).toHaveBeenCalledWith("npm", [
        "install",
        "--legacy-peer-deps",
        "--save-exact",
        "--prefix",
        at.dir,
        "@team/rota@2",
    ]);
    expect(readSetup(at.file)).toEqual({
        ...initial,
        plugins: ["./keep.mjs", "@team/rota"],
    });
    expect(at.said.join("\n")).toContain("@team/rota@2.3.4");
    expect(readSetup(join(at.dir, "package.json"))?.["dependencies"]).toEqual({
        "@team/rota": "2.3.4",
    });
    at.run.mockImplementation(async () => {
        fs.rmSync(join(at.dir, "node_modules", "@team/rota"), {
            recursive: true,
        });

        return { code: 0, text: "removed" };
    });
    expect(await at.cli("plugin", "remove", "@team/rota")).toBe(0);
    expect(at.run).toHaveBeenLastCalledWith("npm", [
        "uninstall",
        "--legacy-peer-deps",
        "--prefix",
        at.dir,
        "@team/rota",
    ]);
    expect(fs.existsSync(join(at.dir, "node_modules", "@team/rota"))).toBe(
        false
    );
    expect(at.said.join("\n")).toContain("Uninstalled the package @team/rota.");
    expect(readSetup(at.file)?.["plugins"]).toEqual(["./keep.mjs"]);
    expect(await at.cli("plugin", "remove", "@team/rota")).toBe(1);
    const before = fs.readFileSync(at.file, "utf8");

    at.run.mockResolvedValue({ code: 4, text: "registry unavailable" });
    expect(await at.cli("plugin", "add", "rota")).toBe(1);
    expect(fs.readFileSync(at.file, "utf8")).toBe(before);
    expect(at.said.join("\n")).toContain("registry unavailable");
});
