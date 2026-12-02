// Own real files and child-process cut points for publication recovery tests.
import * as fs from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import { stagePlugin, stagePluginTrust } from "../../src/cli/plugin/update.ts";
import { trustHome } from "./trust-home.ts";

const names = [
    "package.json",
    "package-lock.json",
    "npm-shrinkwrap.json",
    "plugins.lock.json",
    "node_modules/rota/package.json",
    "node_modules/rota/index.mjs",
];

/** Prepare complete earlier and candidate trees with valid trust locks. */
export const publicationHome = async () => {
    const at = trustHome();
    at.install(at.directory, "rota", "1.0.0");
    at.configure({ plugins: ["rota"] });
    expect(await at.cli("plugin", "trust")).toBe(0);

    for (const name of ["package-lock.json", "npm-shrinkwrap.json"])
        fs.writeFileSync(join(at.directory, name), "old npm record");

    const snapshot = (directory = at.directory) =>
        names.map((name) => fs.readFileSync(join(directory, name), "utf8"));

    const before = snapshot();
    const stage = stagePlugin(at.directory);
    at.install(stage, "rota", "2.0.0");

    for (const name of ["package-lock.json", "npm-shrinkwrap.json"])
        fs.writeFileSync(join(stage, name), "new npm record");
    stagePluginTrust(at.config, stage, "rota");
    const candidate = snapshot(stage);

    return { ...at, stage, before, candidate, snapshot };
};

/** End a separate process at a rename so no in-memory publication state survives. */
export const cutPublication = (
    directory: string,
    stage: string,
    stop: number,
    mode = "publish"
): void => {
    const result = spawnSync(
        process.execPath,
        [
            "--import",
            fileURLToPath(
                new URL("../runtime-source-loader.mjs", import.meta.url)
            ),
            fileURLToPath(new URL("./publication-exit.mjs", import.meta.url)),
            directory,
            stage,
            String(stop),
            mode,
        ],
        { encoding: "utf8" }
    );

    expect(result.status, result.stderr).toBe(91);
};
