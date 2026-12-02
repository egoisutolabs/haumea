// Build isolated setups with import side effects that expose trust failures.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { pluginEntries, pluginFiles } from "../../../src/plugins/files.ts";
import { trustPlugins } from "../../../src/plugins/trust.ts";

/** Create a plugin that writes a marker as soon as Node imports it. */
export const trustSetup = (mode?: "off" | "warn" | "required") => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-trust-"));
    const config = join(directory, "haumea.json");
    const file = join(directory, "plugins", "reviewed.mjs");
    const marker = join(directory, "imported");
    const body = `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'ran'); export default h => h.plugin({ name: 'reviewed' });`;
    mkdirSync(join(directory, "plugins"));
    writeFileSync(file, body);
    writeFileSync(
        config,
        JSON.stringify({
            pluginTrust: mode,
            models: {
                url: "http://localhost",
                apiKey: "test",
                worker: "test",
                assessor: "test",
            },
            sources: {},
            policy: { mode: "off", rules: [], sources: {}, tools: [] },
        })
    );
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));

    return {
        directory,
        config,
        file,
        marker,
        body,
        files: () => pluginFiles(config, []),
        trust: () => trustPlugins(config, pluginEntries(config, [])),
    };
};
