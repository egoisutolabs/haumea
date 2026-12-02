// Own regression witnesses for changes between plugin discovery, checking and import.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { pluginEntries, pluginFiles } from "../../src/plugins/files.ts";
import { loadPlugins } from "../../src/plugins/load.ts";
import { trustPlugins } from "../../src/plugins/trust.ts";
import { trustSetup } from "../support/plugin/trust.ts";

it("refuses an entry changed during an earlier awaited factory", async () => {
    const at = trustSetup("required");
    at.trust();

    const result = await Effect.runPromiseExit(
        loadPlugins({
            files: at.files(),
            bundled: [
                {
                    name: "earlier",
                    plugin: (h) => {
                        writeFileSync(
                            at.file,
                            `${at.body}\n// changed during factory`
                        );

                        return h.plugin({ name: "earlier" });
                    },
                },
            ],
        })
    );

    expect(existsSync(at.marker)).toBe(false);
    expect(result._tag).toBe("Failure");
});

it("refuses a package helper added after the initial check", async () => {
    const at = trustSetup("required");
    const directory = join(at.directory, "node_modules", "reviewed-package");
    mkdirSync(directory, { recursive: true });
    writeFileSync(
        join(directory, "package.json"),
        JSON.stringify({
            name: "reviewed-package",
            version: "1.0.0",
            exports: "./main.mjs",
        })
    );
    writeFileSync(
        join(directory, "main.mjs"),
        "import './helper.mjs'; export default h => h.plugin({name: 'package'});"
    );
    trustPlugins(at.config, pluginEntries(at.config, ["reviewed-package"]));

    const result = await Effect.runPromiseExit(
        loadPlugins({
            files: pluginFiles(at.config, ["reviewed-package"]),
            bundled: [
                {
                    name: "earlier",
                    plugin: (h) => {
                        writeFileSync(
                            join(directory, "helper.mjs"),
                            `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(at.marker)}, 'unreviewed');`
                        );

                        return h.plugin({ name: "earlier" });
                    },
                },
            ],
        })
    );

    expect(existsSync(at.marker)).toBe(false);
    expect(result._tag).toBe("Failure");
});
