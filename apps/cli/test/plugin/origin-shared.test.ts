// Own package subpath identity coverage for the shared manifest lookup.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { pluginOrigin } from "../../src/cli/plugin/list.ts";
import { checkOrigins } from "../../src/cli/plugin/load.ts";
import { trustHome } from "./trust-home.ts";

it("finds the owning manifest for a package export subpath", () => {
    const directory = mkdtempSync(join(tmpdir(), "plugin-origin-"));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const root = join(directory, "node_modules", "@team", "plugin");
    mkdirSync(join(root, "dist"), { recursive: true });
    writeFileSync(
        join(root, "package.json"),
        JSON.stringify({ name: "@team/plugin", version: "2.0.0" })
    );
    const file = join(root, "dist", "command.mjs");
    writeFileSync(file, "export default () => {};");
    expect(
        pluginOrigin(join(directory, "haumea.json"), {
            origin: "@team/plugin/command",
            name: "command",
            disabled: false,
            file,
        })
    ).toMatchObject({ kind: "package", version: "2.0.0", path: file });
});

it("discovers configured, local and disabled origins once without resolving missing packages", () => {
    const at = trustHome();
    at.configure({
        plugins: ["missing-package", "./plugins/reviewed.mjs"],
        disabledPlugins: [{ name: "disabled", origin: "missing-disabled" }],
    });
    writeFileSync(join(at.directory, "plugins", "z.mjs"), "");
    writeFileSync(join(at.directory, "plugins", "a.ts"), "");
    expect(checkOrigins(at.context)).toEqual([
        "missing-package",
        at.file,
        join(at.directory, "plugins", "a.ts"),
        join(at.directory, "plugins", "z.mjs"),
        "missing-disabled",
    ]);
});
