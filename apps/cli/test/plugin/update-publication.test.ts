// Preserve the installed tree and npm records if publishing a checked update fails.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import {
    publishDependencyTree,
    stagePlugin,
} from "../../src/cli/plugin/update.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "restores files locally after publication rename %s fails",
    (failAt) => {
        const dir = fs.mkdtempSync(join(tmpdir(), "haumea-publish-"));
        const target = join(dir, "node_modules", "rota");
        onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
        fs.mkdirSync(target, { recursive: true });
        writeSetup(join(target, "package.json"), { version: "1.0.0" });
        fs.writeFileSync(join(target, "index.mjs"), "old working plugin");
        writeSetup(join(dir, "package.json"), {
            dependencies: { rota: "1.0.0" },
        });
        writeSetup(join(dir, "package-lock.json"), { version: "old" });

        const paths = [
            "package.json",
            "package-lock.json",
            "node_modules/rota/package.json",
            "node_modules/rota/index.mjs",
        ];

        const before = paths.map((path) =>
            fs.readFileSync(join(dir, path), "utf8")
        );

        const stage = stagePlugin(dir);
        fs.cpSync(join(dir, "node_modules"), join(stage, "node_modules"), {
            recursive: true,
        });
        writeSetup(join(stage, "node_modules", "rota", "package.json"), {
            version: "2.0.0",
        });
        writeSetup(join(stage, "package.json"), {
            dependencies: { rota: "2.0.0" },
        });
        writeSetup(join(stage, "package-lock.json"), { version: "new" });
        let moves = 0;
        expect(() =>
            publishDependencyTree(dir, stage, {
                rename: (from, to) => {
                    if (++moves === failAt)
                        throw new Error("publication refused");
                    fs.renameSync(from, to);
                },
            })
        ).toThrow("publication refused");
        expect(
            paths.map((path) => fs.readFileSync(join(dir, path), "utf8"))
        ).toEqual(before);
    }
);
