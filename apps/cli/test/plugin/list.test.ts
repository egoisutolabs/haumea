// Check plugin inventory output and the failures reported by plugin commands.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { Problem, type Context } from "../../src/cli/context.ts";
import { plugin } from "../../src/cli/plugin.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";
import { thisComputer } from "../../src/cli/system.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-plugin-list-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];
    const run = vi.fn(async () => ({ code: 0, text: "" }));

    const context: Context = {
        env: { HAUMEA_CONFIG: file },
        cwd: dir,
        say: (text) => void said.push(text),
        readSecret: async () => "",
        system: { ...thisComputer(), run },
    };

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    writeSetup(file, {});

    return {
        file,
        said,
        run,
        cli: (...words: ReadonlyArray<string>) =>
            plugin(context, words, new Set(["help"])),
    };
};

it("prints the API version before plugin parts and exposes the same inventory as JSON", async () => {
    const at = home();
    await at.cli("new", "rota", "--source", "--tool", "--hook", "--command");
    at.said.length = 0;
    await at.cli("list");
    const plain = [...at.said];
    expect(plain[0]).toBe("plugin API 1");
    expect(plain.at(-1)).toBe(
        `rota: Source kinds rota; tools plugin_rota_echo; hooks toolCall; commands rota [${join(at.file, "..", "plugins", "rota.mjs")}] data: ${join(at.file, "..", "state", "plugins", "rota")}`
    );
    at.said.length = 0;
    await at.cli("list", "--json");
    expect(at.said).toHaveLength(1);
    const result = JSON.parse(at.said[0] ?? "");
    expect(result).toMatchObject({
        apiVersion: 1,
        plugins: expect.arrayContaining([
            expect.objectContaining({
                name: "rota",
                id: join(at.file, "..", "plugins", "rota.mjs"),
                disabled: false,
                origin: {
                    kind: "file",
                    path: join(at.file, "..", "plugins", "rota.mjs"),
                },
                sources: ["rota"],
                tools: ["plugin_rota_echo"],
                skills: [],
                hooks: ["toolCall"],
                commands: ["rota"],
                agents: [],
                partsLine: plain.at(-1),
            }),
        ]),
    });
    expect(
        result.plugins.map((entry: { partsLine: string }) => entry.partsLine)
    ).toEqual(plain.slice(1));
});

it("keeps a Problem from the package runner and converts an unexpected failure", async () => {
    const at = home();
    const problem = new Problem("installation refused");
    at.run.mockRejectedValueOnce(problem);
    await expect(at.cli("add", "rota")).rejects.toBe(problem);
    at.run.mockRejectedValueOnce(new Error("network unavailable"));
    await expect(at.cli("add", "rota")).rejects.toBeInstanceOf(Problem);
    expect(fs.readFileSync(at.file, "utf8")).toBe("{}\n");
});

it("validates configured package names before running npm", async () => {
    const at = home();
    writeSetup(at.file, { plugins: [123] });
    await expect(at.cli("add", "rota")).rejects.toBeInstanceOf(Problem);
    expect(at.run).not.toHaveBeenCalled();
    expect(at.said).toEqual([]);
});

it.each([
    ["list", "--other"],
    ["list", "--json", "extra"],
    ["types", "extra"],
    ["new", "help", "--command"],
    ["add", "../local"],
])("refuses invalid arguments: %s", async (...words) => {
    const at = home();
    await expect(at.cli(...words)).rejects.toBeInstanceOf(Problem);
});
