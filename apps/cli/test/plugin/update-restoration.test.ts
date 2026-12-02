// Own failures that must retain a usable plugin tree or a recoverable backup.
import * as fs from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
    readTrustLock,
    trustLockPath,
    writeTrustLock,
} from "@haumea/core/plugins/trust.ts";
import { installedVersion } from "../../src/cli/plugin/install.ts";
import { updatePlugins } from "../../src/cli/plugin/update.ts";
import { trustHome } from "./trust-home.ts";

it("keeps the earlier backup and prints the recovery command when publication and rollback both fail", async () => {
    const at = trustHome();
    at.install(at.directory, "rota", "1.0.0");
    at.configure({ plugins: ["rota"] });
    let moves = 0;
    await expect(
        updatePlugins(at.context, undefined, new Set(), {
            writeTrust: writeTrustLock,
            rename: (from, to) => {
                if (from.endsWith("/node_modules") && ++moves >= 2)
                    throw new Error("rename refused");
                fs.renameSync(from, to);
            },
        })
    ).rejects.toThrow("Plugin update failed");

    const stage = fs
        .readdirSync(at.directory)
        .find((name) => name.startsWith(".plugin-update-"));

    expect(stage, at.said.join("\n")).toBeDefined();
    const backup = join(at.directory, stage ?? "missing", "previous");
    expect(installedVersion(backup, "rota")).toBe("1.0.0");
    expect(at.said.join("\n")).toContain(backup);
    expect(at.said.join("\n")).toContain("haumea plugin check");
    expect(at.said.join("\n")).not.toContain("The update was not kept");
    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
    expect(installedVersion(at.directory, "rota")).toBe("1.0.0");
    expect(fs.existsSync(backup)).toBe(false);
});

it("keeps the earlier version and approval when the candidate trust lock cannot be written", async () => {
    const at = trustHome();
    at.install(at.directory, "rota", "1.0.0");
    at.configure({ plugins: ["rota"], pluginTrust: "required" });
    expect(await at.cli("plugin", "trust")).toBe(0);
    const before = readTrustLock(at.config);
    await expect(
        updatePlugins(at.context, undefined, new Set(), {
            rename: fs.renameSync,
            writeTrust: () => {
                throw new Error("lock write refused");
            },
        })
    ).rejects.toThrow("Plugin update failed");
    expect(installedVersion(at.directory, "rota")).toBe("1.0.0");
    expect(readTrustLock(at.config)).toEqual(before);
    expect(fs.existsSync(trustLockPath(at.config))).toBe(true);
    expect(at.said.join("\n")).not.toContain("Updated rota");
    expect(at.said.join("\n")).toContain("lock write refused");
});

it("restores the whole earlier tree when the staged trust lock cannot replace the live lock", async () => {
    const at = trustHome();
    at.install(at.directory, "rota", "1.0.0");
    at.configure({ plugins: ["rota"] });
    expect(await at.cli("plugin", "trust")).toBe(0);
    const before = readTrustLock(at.config);
    await expect(
        updatePlugins(at.context, undefined, new Set(), {
            writeTrust: writeTrustLock,
            rename: (from, to) => {
                if (
                    to === trustLockPath(at.config) &&
                    !from.includes("/previous/")
                )
                    throw new Error("lock publication refused");
                fs.renameSync(from, to);
            },
        })
    ).rejects.toThrow("Plugin update failed");
    expect(at.said.join("\n")).toContain("lock publication refused");
    expect(installedVersion(at.directory, "rota")).toBe("1.0.0");
    expect(readTrustLock(at.config)).toEqual(before);
    expect(
        fs
            .readdirSync(at.directory)
            .some((name) => name.startsWith(".plugin-update-"))
    ).toBe(false);
});
