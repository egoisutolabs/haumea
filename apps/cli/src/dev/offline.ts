// `haumea ask --offline`: the words of the `ask` command, and what changes when it runs offline. Both model roles
// run on the built-in rule model, and the config's model endpoint and key are not needed.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { configPath, withSecrets } from "@haumea/core/app/home.ts";
import { Llm } from "@haumea/core/llm.ts";
import { ModelUsage } from "@haumea/core/llm/usage.ts";
import {
    OFFLINE_SYNTAX,
    offlineModel,
} from "@haumea/core/plugins/testing/offline-model.ts";
import { Layer, Schema } from "effect";

/** How to call `haumea ask`. */
export const ASK_USAGE =
    "Usage: haumea ask [--offline] [--logs] [--trace] [--plugin <file>]...";

/**
 * The words after `ask` on this process's command line, or none when another entry started the harness (a test
 * that builds its layers).
 */
export const askWords = (
    argv: ReadonlyArray<string> = process.argv
): ReadonlyArray<string> => (argv[2] === "ask" ? argv.slice(3) : []);

/** What `ask` was asked for: offline or not, and the plugin files to load for this run only. */
export interface AskOptions {
    readonly offline: boolean;
    /** Plugin files that are loaded on top of the setup's own, as the person wrote them. */
    readonly plugins: ReadonlyArray<string>;
    /** Print the log lines of the plugins' own parts (`Effect.log*`), which an offline run hides with the host's. */
    readonly logs: boolean;
    /** Print the spans of the plugins' parts when the session ends. */
    readonly trace: boolean;
}

/** The words of `ask` that take no value. */
const FLAGS: ReadonlySet<string> = new Set(["--offline", "--logs", "--trace"]);

/** The options of `ask`, or the usage text when a word is not one. */
export const askOptions = (
    words: ReadonlyArray<string>
): AskOptions | { readonly problem: string } => {
    const plugins: Array<string> = [];

    for (let index = 0; index < words.length; index++) {
        const word = words[index] ?? "";

        if (FLAGS.has(word)) continue;

        if (word !== "--plugin")
            return {
                problem: `haumea ask does not know ${word}. ${ASK_USAGE}`,
            };

        const file = words[++index];

        if (file === undefined || file.startsWith("--"))
            return {
                problem: `\`--plugin\` needs the file of a plugin after it. ${ASK_USAGE}`,
            };

        plugins.push(file);
    }

    return {
        offline: words.includes("--offline"),
        logs: words.includes("--logs"),
        trace: words.includes("--trace"),
        plugins,
    };
};

/** The plugin files of `--plugin` on this process's command line, as absolute paths. */
export const extraPlugins = (
    words: ReadonlyArray<string> = askWords(),
    cwd = process.cwd()
): ReadonlyArray<string> => {
    const options = askOptions(words);

    return "problem" in options
        ? []
        : options.plugins.map((file) => resolve(cwd, file));
};

/** Whether this process runs the harness offline. */
export const OFFLINE = askWords().includes("--offline");

/** What the harness says at its start when it is offline. */
export const OFFLINE_NOTICE = `Offline: no model is called, and no model endpoint or key is needed. A built-in rule model accepts every message, and follows one syntax: ${OFFLINE_SYNTAX}. The Policy, the hooks, Approvals and the Journal are the real ones.\n\`haumea tools\` shows each tool's arguments, and \`haumea tools <name>\` a line to type here.`;

/** Both roles on the rule model. It has no endpoint, no key, and so no secret to redact. */
export const OfflineLlm = Llm.endpoints({
    worker: offlineModel,
    assessor: offlineModel,
}).pipe(Layer.provide(ModelUsage.layer));

const Models = Schema.Struct({
    models: Schema.optionalKey(
        Schema.Struct({
            url: Schema.optionalKey(Schema.String),
            apiKey: Schema.optionalKey(Schema.String),
        })
    ),
});

const readModels = Schema.decodeUnknownOption(Schema.fromJsonString(Models));

/**
 * The environment for reading the config offline. A fresh setup names the model endpoint and its key as
 * `env:NAME` and has no value for them yet. Offline nothing uses them, so each one that is not set gets a
 * placeholder, and the config reads. Every other `env:` reference is still required, as in `haumea serve`.
 */
export const offlineEnv = (
    env: Readonly<Record<string, string | undefined>>,
    cwd: string
) => {
    const file = configPath(env, cwd);

    if (!existsSync(file)) return env;

    const read = readModels(readFileSync(file, "utf8"));
    const models = read._tag === "Some" ? read.value.models : undefined;
    const known = withSecrets(env, dirname(file));

    const placeholders = [
        [models?.url, "http://offline.invalid"],
        [models?.apiKey, "offline"],
    ].flatMap(([reference, placeholder]) => {
        const name = /^env:(.+)$/.exec(reference ?? "")?.[1];

        return name === undefined || (known[name] ?? "") !== ""
            ? []
            : [[name, placeholder]];
    });

    return { ...env, ...Object.fromEntries(placeholders) };
};
