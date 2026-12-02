// Recover interrupted dependency switches from disk after their process has exited.
import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { installedVersion } from "../../src/cli/plugin/install.ts";
import { cutPublication, publicationHome } from "./publication-home.ts";

it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])(
    "check restores the earlier tree and trust lock after process exit at rename %s",
    async (stop) => {
        const at = await publicationHome();
        cutPublication(at.directory, at.stage, stop);
        expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
        expect(at.snapshot()).toEqual(at.before);
        expect(existsSync(at.stage)).toBe(false);
        expect(await at.cli("plugin", "check")).toBe(0);
        expect(installedVersion(at.directory, "rota")).toBe("1.0.0");
    }
);

it("keeps the complete candidate when the process exits after the commit rename", async () => {
    const at = await publicationHome();
    cutPublication(at.directory, at.stage, 12);
    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
    expect(at.snapshot()).toEqual(at.candidate);
    expect(existsSync(at.stage)).toBe(false);
    expect(await at.cli("plugin", "trust", "--list")).toBe(0);
    expect(at.said.join("\n")).toContain("trusted rota");
});

it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])(
    "resumes rollback after another process exits at reverse rename %s",
    async (stop) => {
        const at = await publicationHome();
        cutPublication(at.directory, at.stage, 11);
        cutPublication(at.directory, at.stage, stop, "recover");
        expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
        expect(at.snapshot()).toEqual(at.before);
        expect(existsSync(at.stage)).toBe(false);
    }
);

it("recovers before update reads the earlier version or runs npm", async () => {
    const at = await publicationHome();
    cutPublication(at.directory, at.stage, 2);
    at.run.mockImplementation(async () => {
        expect(at.snapshot()).toEqual(at.before);

        return { code: 1, text: "registry unavailable" };
    });
    expect(await at.cli("plugin", "update")).toBe(1);
    expect(at.run).toHaveBeenCalledTimes(1);
    expect(at.snapshot()).toEqual(at.before);
    expect(existsSync(at.stage)).toBe(false);
});
