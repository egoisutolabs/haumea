// Tests endpoint names in plugin list and settings resolution in doctor.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { examine } from "../../src/cli/doctor.ts";
import { listPlugins } from "../../src/cli/plugin/list.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

const home = (code: string) => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-models-cli-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, "haumea.json");
    mkdirSync(join(dir, "plugins"));
    writeFileSync(join(dir, "plugins", "models.mjs"), code);
    writeSetup(file, {
        models: {
            url: "https://main.example/v1",
            apiKey: "main-key",
            worker: "worker-id",
            assessor: "plugin:private",
        },
        pluginSettings: { inference: { key: "env:MODEL_KEY" } },
        sources: {},
        policy: { mode: "observe", tools: [], rules: [], sources: {} },
    });
    const said: Array<string> = [];

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file, MODEL_KEY: "inference-secret" },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
    };

    return { said, context };
};

it("lists model names in text and JSON without endpoint secrets", async () => {
    const at = home(
        'export default h => h.plugin({name:"inference",models:[{name:"private",url:"https://private.example/v1",apiKey:"inference-secret",headers:{"x-key":"header-secret"},model:"internal-id"}]});'
    );

    await listPlugins(at.context, new Set(), false);
    expect(at.said.join("\n")).toContain("inference: models private");
    await listPlugins(at.context, new Set(), true);
    expect(at.said.at(-1)).toContain('"models":["private"]');
    expect(at.said.join("\n")).not.toMatch(
        /inference-secret|header-secret|private\.example|internal-id/
    );
});

it("builds configured endpoints with env secrets when doctor resolves the roles", async () => {
    const at = home(
        'export default h => h.configure({settings: h.Settings()("inference", h.Schema.Struct({key:h.Schema.String})), make:({key})=>h.plugin({models:[{name:"private",url:"https://private.example/v1",apiKey:key,model:"internal-id"}]})});'
    );

    const report = await Effect.runPromise(examine(at.context));
    expect(report.problems).toBe(0);
    expect(report.lines).toContain(
        "  · model worker: https://main.example/v1, not asked (offline)"
    );
    expect(report.lines).toContain(
        "  · model assessor: https://private.example/v1, not asked (offline)"
    );
    expect(report.lines.join("\n")).not.toMatch(/inference-secret|internal-id/);
});
