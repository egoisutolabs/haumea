// Owns CLI inventory checks for named plugin helpers.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { plugin } from "../../src/cli/plugin.ts";
import { thisComputer } from "../../src/cli/system.ts";

it("lists helper names in text and JSON plugin inventory", async () => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-agent-list-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "haumea.json");
    mkdirSync(join(dir, "plugins"));
    writeFileSync(file, "{}");
    writeFileSync(
        join(dir, "plugins", "reader.mjs"),
        'export default h => h.plugin({ name: "reader", agents: [{ name: "status-reader", description: "Read status.", prompt: "Read status." }] });'
    );
    const said: string[] = [];

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => {
            said.push(text);
        },
        readSecret: async () => "",
        system: thisComputer(),
    };

    await plugin(context, ["list"], new Set());
    expect(said.join("\n")).toContain("reader: agents status-reader");
    await plugin(context, ["list", "--json"], new Set());
    expect(JSON.parse(said.at(-1) ?? "").plugins).toContainEqual(
        expect.objectContaining({ name: "reader", agents: ["status-reader"] })
    );
});
