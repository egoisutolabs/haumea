// Keep listing secret-free while commands and diagnostics require valid configured parts.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { command } from "../../src/cli/main.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-settings-cli-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];
    fs.mkdirSync(join(dir, "plugins"));
    fs.writeFileSync(
        join(dir, "plugins", "settings.mjs"),
        `export default h=>h.configure({settings: h.Settings()("settings", h.Schema.Struct({token:h.Schema.String})), make:()=>h.plugin({commands:[h.command({name:"configured",description:"configured",run:(_)=>h.Effect.flatMap(h.CurrentCommand,c=>c.say("ran"))})]})});`
    );
    writeSetup(file, {
        pluginSettings: { settings: { token: "env:ABSENT" } },
        models: { apiKey: "env:UNRELATED" },
    });

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
    };

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return {
        dir,
        file,
        said,
        cli: (...words: Array<string>) => command(context, words),
    };
};

it("lists configured plugin names and explains missing parts without reading secrets", async () => {
    const at = home();
    fs.mkdirSync(join(at.dir, ".env"));
    expect(await at.cli("plugin", "list")).toBe(0);
    expect(at.said.join("\n")).toContain("parts need settings");
    expect(await at.cli("help")).toBe(0);
    expect(at.said.join("\n")).toContain(
        "its commands are listed only with its settings"
    );
});

it("refuses commands and checks when a plugin secret is absent, then runs with stored secrets", async () => {
    const at = home();
    expect(await at.cli("configured")).toBe(1);
    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toContain("ABSENT");
    expect(at.said).not.toContain("ran");
    fs.writeFileSync(join(at.dir, ".env"), "ABSENT=stored\n");
    expect(await at.cli("configured")).toBe(0);
    expect(at.said).toContain("ran");
    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
});

it("checks name conflicts between enabled configured plugins", async () => {
    const at = home();
    writeSetup(at.file, { pluginSettings: { settings: { token: "literal" } } });
    fs.writeFileSync(
        join(at.dir, "plugins", "second.mjs"),
        'export default h=>h.plugin({commands:[h.command({name:"configured",description:"clash",run:()=>{}})]});'
    );
    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toContain('command "configured"');
});
