// The `haumea` command as it ships: this package built by the build of the repository into a folder outside it,
// and run by its own `bin/haumea.mjs`. A test of what the command WRITES runs this one, because the build changes
// the text of the sources (it turns `from "./<file>.ts"` into `.js`): the sources that Vitest runs are not it.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Ran } from "./haumea-process.ts";

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url));

const BUILD = fileURLToPath(
    new URL("../../../../tools/build.mjs", import.meta.url)
);

/**
 * Build the command into a new folder outside the repository and answer its entry. The folder holds the built
 * `dist`, a copy of `bin` and `package.json`, and links to this package's `src` (what the build reads) and
 * `node_modules` (what the built files import: `@haumea/core` as it is built, and `effect`).
 */
/** A build of the command: its entry, and the folder to remove after the test. */
export interface BuiltCommand {
    readonly bin: string;
    readonly dir: string;
}

export const buildCommand = (): BuiltCommand => {
    const dir = fs.realpathSync(
        fs.mkdtempSync(join(tmpdir(), "haumea-built-"))
    );

    fs.mkdirSync(join(dir, "bin"));
    fs.copyFileSync(
        join(PACKAGE, "bin", "haumea.mjs"),
        join(dir, "bin", "haumea.mjs")
    );
    fs.copyFileSync(join(PACKAGE, "package.json"), join(dir, "package.json"));
    fs.symlinkSync(join(PACKAGE, "src"), join(dir, "src"));
    fs.symlinkSync(join(PACKAGE, "node_modules"), join(dir, "node_modules"));

    const built = spawnSync(process.execPath, [BUILD], {
        cwd: dir,
        encoding: "utf8",
    });

    if (built.status !== 0)
        throw new Error(`The build of the command failed: ${built.stderr}`);

    return { bin: join(dir, "bin", "haumea.mjs"), dir };
};

/** Run `haumea <words>` of a built command in a home, as a person runs it there. */
export const runBuilt = (
    bin: string,
    home: string,
    words: ReadonlyArray<string>
): Ran => {
    // The secrets of the person who runs the tests must not make a test pass: the model's are taken out.
    const {
        LITELLM_URL: _url,
        LITELLM_API_KEY: _key,
        HAUMEA_CONFIG: _config,
        ...env
    } = process.env;

    const result = spawnSync(process.execPath, [bin, ...words], {
        cwd: home,
        env: { ...env, HAUMEA_HOME: home },
        encoding: "utf8",
        timeout: 60_000,
    });

    if (result.error !== undefined) throw result.error;

    return { status: result.status, output: result.stdout + result.stderr };
};
