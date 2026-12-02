// `haumea plugin test`: run the test files next to the plugin files of a setup with Node's own test runner.
// Nothing is installed: the public entries of haumea and Effect resolve to the haumea that runs this command.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_TEST_FILE } from "@haumea/core/plugins/files.ts";
import { HOST_IMPORTS_URL } from "@haumea/core/plugins/host-imports.ts";
import { paths, Problem, type Context } from "../context.ts";

/** The module that shares the host's entries, as source in a checkout that runs TypeScript and as a built file. */
const REGISTER = new URL(
    `./test-register.${import.meta.url.endsWith(".ts") ? "ts" : "js"}`,
    import.meta.url
).href;

/** The words after `haumea plugin test`: an optional plugin name, and after `--` options for `node --test`. */
const testWords = (words: ReadonlyArray<string>) => {
    const end = words.indexOf("--");
    const own = end === -1 ? words : words.slice(0, end);

    const trace = own.includes("--trace");
    const named = own.filter((word) => word !== "--trace");

    if (named.length > 1 || named[0]?.startsWith("-"))
        throw new Problem(
            "Usage: haumea plugin test [name] [--trace] [-- <node test options>]"
        );

    return {
        name: named[0],
        trace,
        options: end === -1 ? [] : words.slice(end + 1),
    };
};

/** The test files of `plugins/`: all of them, or those of one plugin (`<name>.test.mjs`, `.js` or `.ts`). */
export const pluginTestFiles = (
    directory: string,
    name?: string
): ReadonlyArray<string> => {
    if (!existsSync(directory)) return [];

    return readdirSync(directory)
        .sort()
        .filter(
            (file) =>
                PLUGIN_TEST_FILE.test(file) &&
                (name === undefined ||
                    file.replace(PLUGIN_TEST_FILE, "") === name)
        )
        .map((file) => join(directory, file));
};

/** The arguments of the `node` that runs the tests. The person's own options come last, so they win. */
export const testCommand = (
    files: ReadonlyArray<string>,
    options: ReadonlyArray<string>
): ReadonlyArray<string> => [
    // Node says that reading TypeScript is experimental. That is no news for a person who runs a test.
    "--disable-warning=ExperimentalWarning",
    "--import",
    REGISTER,
    "--test",
    // The same readable report in a terminal and in a pipe, unless the person names another.
    ...(options.some((option) => option.startsWith("--test-reporter"))
        ? []
        : ["--test-reporter=spec"]),
    ...options,
    ...files,
];

/**
 * Run the tests and print what Node's runner prints. A failed test is a Problem with the code of Node's runner,
 * so the command ends with that code. `run` starts the child process; a test of this command gives its own.
 */
export const testPlugins = (
    context: Context,
    words: ReadonlyArray<string>,
    run: typeof spawnSync = spawnSync
): void => {
    const { name, trace, options } = testWords(words);
    const { directory } = paths(context);
    const plugins = join(directory, "plugins");
    const files = pluginTestFiles(plugins, name);

    if (files.length === 0) {
        const all = pluginTestFiles(plugins);

        throw new Problem(
            name === undefined || all.length === 0
                ? `No test files in ${plugins}. A test is a file next to its plugin, named <plugin>.test.mjs. \`haumea plugin new <name>\` writes one with its starter.`
                : `No test file ${name}.test.mjs, .test.js or .test.ts in ${plugins}. The tests there: ${all.map((file) => file.slice(plugins.length + 1)).join(", ")}.`
        );
    }

    const env = { ...context.env, HAUMEA_PLUGIN_TEST_HOST: HOST_IMPORTS_URL };

    const result = run(process.execPath, testCommand(files, options), {
        cwd: directory,
        // `--trace`: each test prints the spans of the plugins' parts that ran in it.
        env: trace ? { ...env, HAUMEA_PLUGIN_TRACE: "1" } : env,
        stdio: "inherit",
    });

    if (result.error !== undefined)
        throw new Problem(`The tests could not start: ${result.error.message}`);

    if (result.status !== 0)
        throw new Problem(
            `A test failed, or the tests could not run (node ended with ${result.status === null ? `signal ${String(result.signal)}` : `code ${result.status}`}). Read the report above, fix it, and run haumea plugin test again.`,
            // The command ends with Node's own code, so a script tells a failed test (1) from a bad option (9).
            { code: result.status ?? 1 }
        );
};
