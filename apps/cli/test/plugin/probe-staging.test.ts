// Resolve local plugins against the candidate dependency tree during update checks.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { probePlugin } from "../../src/cli/plugin/probe.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

it("finds a new clash when a local plugin imports the updated package", async () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-probe-stage-"));
    const config = join(dir, "haumea.json");
    const stage = join(dir, "stage");
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    for (const [root, name] of [
        [dir, "old"],
        [stage, "shared"],
    ]) {
        const target = join(root ?? "", "node_modules", "rota");
        fs.mkdirSync(target, { recursive: true });
        writeSetup(join(target, "package.json"), {
            name: "rota",
            exports: "./index.mjs",
        });
        fs.writeFileSync(
            join(target, "index.mjs"),
            `export const commandName=${JSON.stringify(name)}; export default h=>h.plugin({commands:[h.command({name:"shared",description:"shared",run:()=>{}})]});`
        );
    }

    writeSetup(config, { plugins: ["rota"] });
    fs.mkdirSync(join(dir, "plugins"));
    fs.writeFileSync(
        join(dir, "plugins", "local.mjs"),
        'import {commandName} from "rota"; export default h=>h.plugin({commands:[h.command({name:commandName,description:"local",run:()=>{}})]});'
    );

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: config },
        say: () => {},
        readSecret: async () => "",
    };

    await expect(
        probePlugin(context, undefined, new Set(), stage)
    ).rejects.toThrow('command "shared"');
});

it("refuses a staged tree that omits an enabled package instead of loading the live copy", async () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-probe-missing-"));
    const config = join(dir, "haumea.json");
    const stage = join(dir, "stage");
    const target = join(dir, "node_modules", "missing");
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(target, { recursive: true });
    fs.mkdirSync(stage);
    writeSetup(config, { plugins: ["missing"] });
    writeSetup(join(target, "package.json"), {
        name: "missing",
        exports: "./index.mjs",
    });
    fs.writeFileSync(
        join(target, "index.mjs"),
        'export default h=>h.plugin({name:"missing"});'
    );

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: config },
        say: () => {},
        readSecret: async () => "",
    };

    await expect(
        probePlugin(context, undefined, new Set(), stage)
    ).rejects.toThrow("staged");
});
