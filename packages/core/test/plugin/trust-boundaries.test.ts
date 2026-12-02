// Own package closure changes, dependency exclusions and legacy trust behavior.
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { pluginEntries } from "../../src/plugins/files.ts";
import { pluginTrustStatus, trustPlugins } from "../../src/plugins/trust.ts";
import { loadTrustedNative } from "../support/plugin/trust-native.ts";
import { trustSetup } from "../support/plugin/trust.ts";

const packageSetup = () => {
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
    writeFileSync(
        join(root, "main.mjs"),
        "export default h => h.plugin({name:'package'});"
    );
    const entries = () => pluginEntries(at.config, ["reviewed-package"]);

    return {
        ...at,
        root,
        entries,
        approve: () => trustPlugins(at.config, entries()),
    };
};

it("hashes package files outside exports and refuses new or changed helpers", () => {
    const at = packageSetup();
    writeFileSync(join(at.root, "helper.json"), "{}");
    at.approve();
    writeFileSync(join(at.root, "helper.json"), '{"changed":true}');
    expect(pluginTrustStatus(at.config, at.entries())[0]?.status).toBe(
        "changed"
    );
    at.approve();
    writeFileSync(join(at.root, "added.json"), "{}");
    expect(pluginTrustStatus(at.config, at.entries())[0]?.status).toBe(
        "changed"
    );
});

it("leaves node_modules dependencies outside approval and resolves their current code", () => {
    const at = packageSetup();
    const dependency = join(at.root, "node_modules", "dependency");
    mkdirSync(dependency, { recursive: true });
    writeFileSync(
        join(dependency, "package.json"),
        '{"name":"dependency","exports":"./main.mjs"}'
    );
    writeFileSync(
        join(dependency, "main.mjs"),
        "export const value = 'before';"
    );
    const output = join(at.directory, "dependency-result");
    writeFileSync(
        join(at.root, "main.mjs"),
        `import {value} from 'dependency'; import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(output)}, value); export default h => h.plugin({name:'package'});`
    );
    at.approve();
    writeFileSync(
        join(dependency, "main.mjs"),
        "export const value = 'after';"
    );
    expect(pluginTrustStatus(at.config, at.entries())[0]?.status).toBe(
        "trusted"
    );
    loadTrustedNative(at.config, ["reviewed-package"]);
    expect(readFileSync(output, "utf8")).toBe("after");
});

it("refuses package symlinks instead of following a mutable helper target", () => {
    const at = packageSetup();
    symlinkSync(at.file, join(at.root, "helper.mjs"));
    expect(at.approve).toThrow("symlinks");
});

it.each(["off", "warn"] as const)(
    "keeps relative imports and original paths in %s mode",
    (mode) => {
        const at = trustSetup(mode);
        mkdirSync(join(at.directory, "plugins", "lib"));
        writeFileSync(
            join(at.directory, "plugins", "lib", "helper.mjs"),
            "export const value = 'helper';"
        );
        writeFileSync(
            at.file,
            `import {value} from './lib/helper.mjs'; import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(at.marker)}, value + ':' + import.meta.url); export default h => h.plugin({name:'reviewed'});`
        );
        loadTrustedNative(at.config);
        expect(readFileSync(at.marker, "utf8")).toContain("helper:file:");
        expect(readFileSync(at.marker, "utf8")).toContain(
            "/plugins/reviewed.mjs"
        );
    }
);
