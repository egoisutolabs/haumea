// Update configured packages independently while preserving local files and activation choices.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { command } from "../../src/cli/main.ts";
import { thisComputer } from "../../src/cli/system.ts";
import { readSetup, writeSetup } from "../../src/cli/setup-file.ts";

it("continues after one package fails, skips local files, and preserves disabled entries", async () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-update-selection-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    for (const name of ["first", "second"]) {
        const target = join(dir, "node_modules", name);
        fs.mkdirSync(target, { recursive: true });
        writeSetup(join(target, "package.json"), {
            name,
            version: "1.0.0",
            exports: "./index.mjs",
        });
        fs.writeFileSync(
            join(target, "index.mjs"),
            `export default h=>h.plugin({name:${JSON.stringify(name)}});`
        );
    }

    fs.writeFileSync(
        join(dir, "file.mjs"),
        'export default h=>h.plugin({name:"local"});'
    );
    writeSetup(file, {
        plugins: ["first", "./file.mjs", "second"],
        disabledPlugins: [{ name: "first", origin: "first" }],
    });
    writeSetup(join(dir, "package.json"), {
        dependencies: { first: "1.0.0", second: "1.0.0" },
    });
    const before = fs.readFileSync(file, "utf8");

    const run = vi.fn(async (_file: string, args: ReadonlyArray<string>) => {
        if (args.at(-1) === "first@latest")
            return { code: 7, text: "registry down" };
        const stage = args[args.indexOf("--prefix") + 1] ?? "";
        fs.cpSync(join(dir, "node_modules"), join(stage, "node_modules"), {
            recursive: true,
        });
        writeSetup(join(stage, "node_modules", "second", "package.json"), {
            name: "second",
            version: "2.0.0",
            exports: "./index.mjs",
        });
        writeSetup(join(stage, "package.json"), {
            dependencies: { first: "1.0.0", second: "2.0.0" },
        });

        return { code: 0, text: "" };
    });

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
        system: { ...thisComputer(), run },
    };

    expect(await command(context, ["plugin", "update"])).toBe(1);
    expect(run).toHaveBeenCalledTimes(2);
    expect(said.join("\n")).toContain("Updated second");
    expect(readSetup(join(dir, "package.json"))?.["dependencies"]).toEqual({
        first: "1.0.0",
        second: "2.0.0",
    });
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(
        fs.readdirSync(dir).some((name) => name.startsWith(".plugin-update-"))
    ).toBe(false);
    expect(await command(context, ["plugin", "update", "unconfigured"])).toBe(
        1
    );
    expect(await command(context, ["plugin", "update", "./file.mjs"])).toBe(1);
    expect(run).toHaveBeenCalledTimes(2);
});
