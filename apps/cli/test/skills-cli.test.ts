// The operator can inspect both plugin skills and home guidance before startup.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import type { Context } from "../src/cli/context.ts";
import { examine } from "../src/cli/doctor.ts";
import { listPlugins } from "../src/cli/plugin/list.ts";
import { activatePlugin } from "../src/cli/plugin/activation.ts";
import { writeSetup } from "../src/cli/setup-file.ts";

const home = () => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-skills-cli-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "haumea.json");
    writeSetup(file, {
        models: {
            url: "http://localhost",
            apiKey: "key",
            worker: "w",
            assessor: "a",
        },
        sources: {},
        policy: { mode: "observe", tools: [], rules: [], sources: {} },
    });
    mkdirSync(join(dir, "skills", "triage"), { recursive: true });
    writeFileSync(
        join(dir, "skills", "triage", "SKILL.md"),
        "---\nname: triage\ndescription: Check alerts.\n---\nBODY_NOT_LISTED"
    );
    mkdirSync(join(dir, "plugins"));
    writeFileSync(
        join(dir, "plugins", "guide.mjs"),
        'export default h => h.plugin({name:"guide", skills:[{name:"guide",description:"Check services.",text:"PLUGIN_BODY_NOT_LISTED"}]});'
    );
    const said: Array<string> = [];

    const context: Context = {
        env: { HAUMEA_CONFIG: file },
        cwd: "/",
        say: (text) => {
            said.push(text);
        },
        readSecret: async () => "",
    };

    return { dir, said, context };
};

it("lists plugin and home skill names in text and JSON without instruction text", async () => {
    const at = home();
    await listPlugins(at.context, new Set(), false);
    expect(at.said.join("\n")).toContain("guide: skills guide");
    expect(at.said.join("\n")).toContain("home skills: skills triage");
    at.said.length = 0;
    await listPlugins(at.context, new Set(), true);
    expect(at.said[0]).toContain('"skills":["triage"]');
    expect(at.said[0]).toContain('"skills":["guide"]');
    expect(at.said[0]).not.toContain("BODY_NOT_LISTED");
});

it("counts the skills in doctor and reports a clash as a startup error", async () => {
    const at = home();
    const report = await Effect.runPromise(examine(at.context));
    expect(report.lines).toContain("  ✓ 2 skills");
    writeFileSync(
        join(at.dir, "skills", "triage", "SKILL.md"),
        "---\nname: guide\ndescription: Collides.\n---\ntext"
    );
    await expect(Effect.runPromise(examine(at.context))).rejects.toThrow(
        /skill.*guide.*already/
    );
});

it("does not treat home guidance as an executable plugin that can be disabled", async () => {
    const at = home();
    await expect(
        activatePlugin(at.context, "home skills", false, new Set())
    ).rejects.toThrow("Home skills are instruction files");
    await expect(Effect.runPromise(examine(at.context))).resolves.toMatchObject(
        { lines: expect.arrayContaining(["  ✓ 2 skills"]) }
    );
});
