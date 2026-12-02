// Keep approval records aligned with successful package installs and partial updates.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readTrustLock, trustLockPath } from "@haumea/core/plugins/trust.ts";
import { trustHome } from "./trust-home.ts";

it("records package entry and manifest hashes after add, while leaving other changes untrusted", async () => {
    const at = trustHome();
    expect(await at.cli("plugin", "trust")).toBe(0);
    const previous = readTrustLock(at.config).plugins["./plugins/reviewed.mjs"];
    writeFileSync(at.file, `${at.body}\n// changed`);
    expect(await at.cli("plugin", "add", "@team/rota@1.0.0")).toBe(0);
    const lock = readTrustLock(at.config);
    expect(lock.plugins["@team/rota"]?.version).toBe("1.0.0");
    expect(Object.keys(lock.plugins["@team/rota"]?.files ?? {})).toHaveLength(
        2
    );
    expect(lock.plugins["./plugins/reviewed.mjs"]).toEqual(previous);
    const before = readFileSync(trustLockPath(at.config), "utf8");
    at.run.mockResolvedValue({ code: 1, text: "npm failed" });
    expect(await at.cli("plugin", "add", "@team/failed")).toBe(1);
    expect(readFileSync(trustLockPath(at.config), "utf8")).toBe(before);
});

it("publishes required approvals for the full updated package at its installed paths", async () => {
    const at = trustHome();
    at.install(at.directory, "@team/one", "1.0.0");
    at.configure({ plugins: ["@team/one"], pluginTrust: "required" });
    expect(await at.cli("plugin", "trust")).toBe(0);
    at.run.mockImplementation(async (_file, args) => {
        const stage = args[args.indexOf("--prefix") + 1] ?? at.directory;
        at.install(stage, "@team/one", "2.0.0");
        writeFileSync(
            join(stage, "node_modules", "@team/one", "helper.mjs"),
            "export const value = 1;"
        );

        return { code: 0, text: "installed" };
    });
    expect(await at.cli("plugin", "update", "@team/one")).toBe(0);
    expect(
        Object.keys(readTrustLock(at.config).plugins["@team/one"]?.files ?? {})
    ).toHaveLength(3);
    expect(await at.cli("plugin", "trust", "--list")).toBe(0);
    expect(at.said.join("\n")).toContain("trusted @team/one");
    expect(await at.cli("plugin", "check")).toBe(0);
});

it("records successful updates even when a later package update fails", async () => {
    const at = trustHome();
    at.install(at.directory, "@team/one", "1.0.0");
    at.install(at.directory, "@team/two", "1.0.0");
    at.configure({ plugins: ["@team/one", "@team/two"] });
    expect(await at.cli("plugin", "trust")).toBe(0);
    const before = readTrustLock(at.config);
    at.run.mockImplementation(async (_file, args) => {
        const spec = args.at(-1);
        const stage = args[args.indexOf("--prefix") + 1] ?? at.directory;
        at.install(stage, "@team/one", "2.0.0");
        at.install(
            stage,
            "@team/two",
            spec === "@team/two@latest" ? "2.0.0" : "1.0.0",
            spec === "@team/two@latest" ? 99 : 1
        );

        return { code: 0, text: "installed" };
    });
    expect(await at.cli("plugin", "update")).toBe(1);
    const after = readTrustLock(at.config);
    expect(after.plugins["@team/one"]?.version).toBe("2.0.0");
    expect(after.plugins["@team/two"]).toEqual(before.plugins["@team/two"]);
    expect(after.plugins["./plugins/reviewed.mjs"]).toEqual(
        before.plugins["./plugins/reviewed.mjs"]
    );
    expect(await at.cli("plugin", "trust", "--list")).toBe(0);
    expect(at.said.join("\n")).toContain("trusted @team/one");
    expect(at.said.join("\n")).toContain("trusted @team/two");
});
