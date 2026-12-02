// The build replaces the files of a package's `dist` without ever removing the directory: a command that runs from
// the checkout during a build never finds a file missing.
import { execFileSync } from "node:child_process";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const tools = join(import.meta.dirname, "../../../tools");

/** A package with one source file and a `dist` of an earlier build. */
const packageWith = (source: string) => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-build-"));

    mkdirSync(join(directory, "src"));
    mkdirSync(join(directory, "dist/old"), { recursive: true });
    writeFileSync(join(directory, "src/main.ts"), source);
    writeFileSync(join(directory, "dist/main.js"), "export const built = 1;\n");
    writeFileSync(join(directory, "dist/old/gone.js"), "export {};\n");
    writeFileSync(join(directory, "dist/same.js"), "export {};\n");

    return directory;
};

describe("the build of a package", () => {
    it("keeps the old tree whole until the new one is complete, then leaves only the new one", () => {
        const directory = packageWith("export const built: number = 2;\n");

        // What a reader sees while the new tree is written: asked from inside the step that writes it.
        const seen = execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                `import { existsSync, writeFileSync } from "node:fs";
                 import { replaceDirectory } from ${JSON.stringify(join(tools, "swap.mjs"))};
                 import { statSync } from "node:fs";
                 const same = statSync("dist/same.js").ino;
                 replaceDirectory("dist", (fresh) => {
                     writeFileSync(fresh + "/main.js", "export const built = 2;\\n");
                     writeFileSync(fresh + "/same.js", "export {};\\n");
                     console.log(existsSync("dist/main.js"), existsSync("dist/old/gone.js"));
                 });
                 // A file that did not change is not written again.
                 console.log(statSync("dist/same.js").ino === same);`,
            ],
            { cwd: directory, encoding: "utf8" }
        );

        expect(seen.trim()).toBe("true true\ntrue");
        expect(readFileSync(join(directory, "dist/main.js"), "utf8")).toBe(
            "export const built = 2;\n"
        );
        expect(existsSync(join(directory, "dist/old"))).toBe(false);
        expect(readdirSync(join(directory, "node_modules/.build"))).toEqual([]);
    });

    it("builds src into dist with the types taken out, and drops a file whose source is gone", () => {
        const directory = packageWith("export const built: number = 2;\n");

        execFileSync(process.execPath, [join(tools, "build.mjs")], {
            cwd: directory,
        });

        expect(
            readFileSync(join(directory, "dist/main.js"), "utf8").trim()
        ).toMatch(/^export const built\s*=\s*2;$/);
        expect(existsSync(join(directory, "dist/old/gone.js"))).toBe(false);
    });

    it("leaves the old tree as it was when the build fails", () => {
        const directory = packageWith("export const = ;\n");

        expect(() =>
            execFileSync(process.execPath, [join(tools, "build.mjs")], {
                cwd: directory,
                stdio: "pipe",
            })
        ).toThrow();
        expect(readFileSync(join(directory, "dist/main.js"), "utf8")).toBe(
            "export const built = 1;\n"
        );
        expect(existsSync(join(directory, "dist/old/gone.js"))).toBe(true);
    });
});
