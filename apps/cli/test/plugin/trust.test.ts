// Exercise trust commands and doctor without executing unreviewed code in required mode.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readTrustLock, trustLockPath } from "@haumea/core/plugins/trust.ts";
import { trustHome } from "./trust-home.ts";

it("lists new, trusted, and changed files without importing them or needing secrets", async () => {
    const at = trustHome();
    at.configure({ pluginTrust: "required", models: { apiKey: "env:ABSENT" } });
    expect(await at.cli("plugin", "trust", "--list")).toBe(0);
    expect(at.said.join("\n")).toContain("new reviewed");
    expect(existsSync(trustLockPath(at.config))).toBe(false);
    expect(await at.cli("plugin", "trust", "reviewed")).toBe(0);
    expect(await at.cli("plugin", "trust", "--list")).toBe(0);
    expect(at.said.join("\n")).toContain("trusted reviewed");
    writeFileSync(at.file, `${at.body}\n// changed`);
    expect(await at.cli("plugin", "trust", "--list")).toBe(0);
    expect(at.said.join("\n")).toContain("changed reviewed");
    expect(existsSync(at.marker)).toBe(false);
    expect(Object.keys(readTrustLock(at.config).plugins)).toEqual([
        "./plugins/reviewed.mjs",
    ]);
});

it("trusts selected files and preserves unrelated approvals", async () => {
    const at = trustHome();
    expect(await at.cli("plugin", "trust")).toBe(0);
    const before = readTrustLock(at.config).plugins["./plugins/reviewed.mjs"];
    writeFileSync(at.file, `${at.body}\n// changed`);
    const extra = join(at.directory, "plugins", "extra.mjs");
    writeFileSync(extra, "throw new Error('must not run');");
    expect(await at.cli("plugin", "trust", "./plugins/extra.mjs")).toBe(0);
    expect(readTrustLock(at.config).plugins["./plugins/reviewed.mjs"]).toEqual(
        before
    );
    expect(await at.cli("plugin", "trust", "absent")).toBe(1);
    expect(await at.cli("plugin", "trust", "reviewed", "extra")).toBe(1);
    expect(existsSync(at.marker)).toBe(false);
});

it.each([false, true])(
    "records new starters only when a lock already exists: %s",
    async (locked) => {
        const at = trustHome();

        if (locked) expect(await at.cli("plugin", "trust")).toBe(0);
        writeFileSync(at.file, `${at.body}\n// changed`);
        expect(await at.cli("plugin", "new", "fresh", "--hook")).toBe(0);
        expect(existsSync(trustLockPath(at.config))).toBe(locked);

        if (locked) {
            expect(
                readTrustLock(at.config).plugins["./plugins/fresh.mjs"]
            ).toBeDefined();
            expect(await at.cli("plugin", "trust", "--list")).toBe(0);
            expect(at.said.join("\n")).toContain("changed reviewed");
            const lock = readFileSync(trustLockPath(at.config), "utf8");
            expect(await at.cli("plugin", "new", "fresh", "--hook")).toBe(1);
            expect(readFileSync(trustLockPath(at.config), "utf8")).toBe(lock);
        }
    }
);

it.each(["warn", "required"] as const)(
    "doctor reports changed files in %s mode",
    async (mode) => {
        const at = trustHome();
        expect(await at.cli("plugin", "trust")).toBe(0);
        at.configure({ pluginTrust: mode });
        writeFileSync(at.file, `${at.body}\n// changed`);
        expect(await at.cli("doctor", "--offline")).toBe(
            mode === "warn" ? 0 : 1
        );
        expect(at.said.join("\n")).toContain("changed");
        expect(at.said.join("\n")).toContain(at.file);
        expect(at.said.join("\n")).toContain("haumea plugin trust");
        expect(existsSync(at.marker)).toBe(mode === "warn");
    }
);

it("lists and trusts disabled files without importing them", async () => {
    const at = trustHome();
    at.configure({
        disabledPlugins: [
            { name: "reviewed", origin: "./plugins/reviewed.mjs" },
        ],
    });
    expect(await at.cli("plugin", "trust")).toBe(0);
    expect(await at.cli("plugin", "trust", "--list")).toBe(0);
    expect(at.said.join("\n")).toContain("trusted reviewed");
    expect(existsSync(at.marker)).toBe(false);
});

it("refuses untrusted code in plugin diagnostics as well as startup", async () => {
    const at = trustHome();
    at.configure({ pluginTrust: "required" });
    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toContain("haumea plugin trust");
    expect(existsSync(at.marker)).toBe(false);
});
