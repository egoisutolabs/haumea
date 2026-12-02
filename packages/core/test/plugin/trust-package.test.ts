// Cover package manifest, entry, version, and resolution changes without imports.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { pluginEntries, pluginFiles } from "../../src/plugins/files.ts";
import {
    pluginTrustStatus,
    readTrustLock,
    trustPlugins,
} from "../../src/plugins/trust.ts";
import { checkPluginTrust } from "../../src/plugins/trust/runtime.ts";
import { trustSetup } from "../support/plugin/trust.ts";

it.each(["entry", "manifest", "version", "resolution"])(
    "detects a package %s change even when package.json is not exported",
    (change) => {
        const at = trustSetup("required");

        const directory = join(
            at.directory,
            "node_modules",
            "@team",
            "reviewed"
        );

        mkdirSync(directory, { recursive: true });

        const manifest = {
            name: "@team/reviewed",
            version: "1.0.0",
            exports: "./main.mjs",
        };

        const file = join(directory, "package.json");
        writeFileSync(file, JSON.stringify(manifest));
        writeFileSync(join(directory, "main.mjs"), at.body);
        const entries = () => pluginEntries(at.config, ["@team/reviewed"]);
        trustPlugins(at.config, entries());
        const record = readTrustLock(at.config).plugins["@team/reviewed"];
        expect(record?.version).toBe("1.0.0");
        expect(Object.keys(record?.files ?? {})).toHaveLength(2);

        if (change === "entry")
            writeFileSync(
                join(directory, "main.mjs"),
                `${at.body}\n// changed`
            );

        if (change === "manifest")
            writeFileSync(file, `${JSON.stringify(manifest)}\n`);

        if (change === "version")
            writeFileSync(
                file,
                JSON.stringify({ ...manifest, version: "2.0.0" })
            );

        if (change === "resolution") {
            writeFileSync(join(directory, "other.mjs"), at.body);
            writeFileSync(
                file,
                JSON.stringify({ ...manifest, exports: "./other.mjs" })
            );
        }

        expect(pluginTrustStatus(at.config, entries())[0]?.status).toBe(
            "changed"
        );
        expect(() =>
            checkPluginTrust(pluginFiles(at.config, ["@team/reviewed"]))
        ).toThrow("haumea plugin trust");
    }
);

it("leaves disabled plugin code untouched and does not require its approval", () => {
    const at = trustSetup("required");
    writeFileSync(
        at.config,
        JSON.stringify({
            pluginTrust: "required",
            disabledPlugins: [
                { name: "reviewed", origin: "./plugins/reviewed.mjs" },
            ],
        })
    );
    expect(checkPluginTrust(pluginFiles(at.config, []))).toEqual([]);
    trustPlugins(at.config, pluginEntries(at.config, [], true));
    expect(
        pluginTrustStatus(at.config, pluginEntries(at.config, [], true))[0]
            ?.status
    ).toBe("trusted");
});
