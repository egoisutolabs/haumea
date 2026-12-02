// Own snapshot isolation, relative import refusal and package dependency boundaries.
import {
    existsSync,
    mkdirSync,
    readFileSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { pluginEntries } from "../../src/plugins/files.ts";
import { loadPlugins } from "../../src/plugins/load.ts";
import { trustPlugins } from "../../src/plugins/trust.ts";
import { loadTrustedNative } from "../support/plugin/trust-native.ts";
import { trustSetup } from "../support/plugin/trust.ts";

it("loads a private copy named by its hash with the same extension", () => {
    const at = trustSetup("required");
    writeFileSync(
        at.file,
        `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(at.marker)}, import.meta.url); export default h => h.plugin({name:'reviewed'});`
    );
    at.trust();
    loadTrustedNative(at.config);
    const url = new URL(readFileSync(at.marker, "utf8"));
    expect(url.pathname).toMatch(
        /\/state\/\.plugin-snapshots\/[a-f0-9]{64}\/[a-f0-9]{64}\.mjs$/
    );
    expect(statSync(url).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(url.pathname)).mode & 0o777).toBe(0o700);
    expect(readFileSync(url, "utf8")).toBe(readFileSync(at.file, "utf8"));
});

it.each([
    "import './lib/helper.mjs';",
    "export { value } from './lib/helper.mjs';",
    "await import('./lib/helper.mjs');",
])("refuses single file relative imports: %s", (prefix) => {
    const at = trustSetup("required");
    mkdirSync(join(at.directory, "plugins", "lib"));
    writeFileSync(
        join(at.directory, "plugins", "lib", "helper.mjs"),
        "export const value = 1;"
    );
    writeFileSync(at.file, `${prefix}\n${at.body}`);
    at.trust();
    expect(() => loadTrustedNative(at.config)).toThrow(
        "Make it a package or one file"
    );
    expect(existsSync(at.marker)).toBe(false);
});

it("uses the captured helper even when entry code changes the original helper", () => {
    const at = trustSetup("required");
    const root = join(at.directory, "node_modules", "reviewed-package");
    mkdirSync(root, { recursive: true });
    writeFileSync(
        join(root, "package.json"),
        JSON.stringify({
            name: "reviewed-package",
            version: "1.0.0",
            exports: "./main.mjs",
        })
    );
    const helper = join(root, "helper.mjs");
    const output = join(at.directory, "package-result");
    writeFileSync(helper, "export const value = 'reviewed';");
    writeFileSync(
        join(root, "main.mjs"),
        `import {writeFileSync} from 'node:fs';
        writeFileSync(${JSON.stringify(helper)}, "export const value = 'changed';");
        const {value} = await import('./helper.mjs');
        writeFileSync(${JSON.stringify(output)}, value);
        export default h => h.plugin({name:'package'});`
    );
    trustPlugins(at.config, pluginEntries(at.config, ["reviewed-package"]));
    loadTrustedNative(at.config, ["reviewed-package"]);
    expect(readFileSync(helper, "utf8")).toContain("changed");
    expect(readFileSync(output, "utf8")).toBe("reviewed");
});

it("refuses copied discovery arrays rather than silently losing required trust", async () => {
    const at = trustSetup("required");
    await expect(
        Effect.runPromise(loadPlugins({ files: [...at.files()] }))
    ).rejects.toThrow("trust context is missing");
    expect(existsSync(at.marker)).toBe(false);
});
