// Start the `haumea` command of this checkout's sources as a child process of a test, with a home of its own.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LOADER = new URL("../runtime-source-loader.mjs", import.meta.url).href;
const ENTRY = fileURLToPath(new URL("./haumea-source.mjs", import.meta.url));

/** What one run of the command printed, and how it ended. */
export interface Ran {
    readonly status: number | null;
    readonly output: string;
}

/** Run `haumea <words>` with `config` as its config file. `input` is what a person would type, line by line. */
export const haumea = (
    config: string,
    words: ReadonlyArray<string>,
    input = ""
): Ran => {
    // The secrets of the person who runs the tests must not make a test pass: the model's are taken out.
    const { LITELLM_URL: _url, LITELLM_API_KEY: _key, ...env } = process.env;

    const result = spawnSync(
        process.execPath,
        ["--import", LOADER, ENTRY, ...words],
        {
            // A plugin lives outside the checkout: nothing resolves from the working directory.
            cwd: fileURLToPath(new URL(".", `file://${config}`)),
            env: { ...env, HAUMEA_CONFIG: config },
            encoding: "utf8",
            input,
            timeout: 60_000,
        }
    );

    if (result.error !== undefined) throw result.error;

    return { status: result.status, output: result.stdout + result.stderr };
};
