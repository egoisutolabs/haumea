// Keep plugin configuration intact when package operations cannot complete.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { command } from "../../src/cli/main.ts";
import { thisComputer } from "../../src/cli/system.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-package-failure-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];
    const run = vi.fn(async () => ({ code: 0, text: "" }));

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
        system: { ...thisComputer(), run },
    };

    writeSetup(file, {
        plugins: ["rota"],
        disabledPlugins: [{ name: "rota", origin: "rota" }],
    });
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return {
        dir,
        file,
        said,
        run,
        context,
        cli: (...words: Array<string>) => command(context, words),
    };
};

it("leaves the config and disabled record intact when uninstall fails", async () => {
    const at = home();
    const before = fs.readFileSync(at.file, "utf8");
    at.run.mockResolvedValue({ code: 4, text: "uninstall refused" });
    expect(await at.cli("plugin", "remove", "rota")).toBe(1);
    expect(fs.readFileSync(at.file, "utf8")).toBe(before);
    expect(at.said.join("\n")).toContain("uninstall refused");
    expect(at.said.join("\n")).not.toContain("Uninstalled");
});

it("does not configure a package when npm reports success but its installed version cannot be read", async () => {
    const at = home();
    const before = fs.readFileSync(at.file, "utf8");
    expect(await at.cli("plugin", "add", "missing")).toBe(1);
    expect(fs.readFileSync(at.file, "utf8")).toBe(before);
    expect(at.said.join("\n")).toContain("package.json");
});

it("refuses an update without a previous installed version before calling npm", async () => {
    const at = home();
    expect(await at.cli("plugin", "update", "rota")).toBe(1);
    expect(at.run).not.toHaveBeenCalled();
});

it("requires a runner to uninstall a package, and never uses npm to remove a local entry", async () => {
    const at = home();
    const { system: _system, ...context } = at.context;
    expect(await command(context, ["plugin", "remove", "rota"])).toBe(1);
    const local = join(at.dir, "local.mjs");
    fs.writeFileSync(local, "export default () => [];");
    writeSetup(at.file, { plugins: ["./local.mjs"] });
    expect(await at.cli("plugin", "remove", "./local.mjs")).toBe(0);
    expect(fs.existsSync(local)).toBe(true);
    expect(at.run).not.toHaveBeenCalled();
});
