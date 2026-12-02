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
import { type Allowance, allowance } from "./policy.ts";

/** How to call `haumea ask`. */
export const ASK_USAGE =
    "Usage: haumea ask [--offline] [--logs] [--trace] [--plugin <file>]... [--allow <tool>=<tier>]...";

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
    /** Tiers that the person gives to tools of the `--plugin` files for this run only (`policy.ts`). Offline only. */
    readonly allow: ReadonlyArray<Allowance>;
}

/** The words of `ask` that take no value. */
const FLAGS: ReadonlySet<string> = new Set(["--offline", "--logs", "--trace"]);

/** The options of `ask`, or the usage text when a word is not one. */
export const askOptions = (
    words: ReadonlyArray<string>
): AskOptions | { readonly problem: string } => {
    const plugins: Array<string> = [];
    const allow: Array<Allowance> = [];

    for (let index = 0; index < words.length; index++) {
        const word = words[index] ?? "";

        if (FLAGS.has(word)) continue;

        if (word !== "--plugin" && word !== "--allow")
            return {
                problem: `haumea ask does not know ${word}. ${ASK_USAGE}`,
            };

        const value = words[++index];

        if (value === undefined || value.startsWith("--"))
            return {
                problem:
                    word === "--plugin"
                        ? `\`--plugin\` needs the file of a plugin after it. ${ASK_USAGE}`
                        : `\`--allow\` needs <tool>=<tier> after it. ${ASK_USAGE}`,
            };

        if (word === "--plugin") {
            plugins.push(value);
            continue;
        }

        const given = allowance(value);

        if ("problem" in given) return { problem: given.problem };

        allow.push(given);
    }

    const offline = words.includes("--offline");

    // A tier typed at the terminal is for a session of the rule model, never for one where a real model asks.
    if (allow.length > 0 && !offline)
        return {
            problem: `\`--allow\` gives a tier for an offline session only, where the person at the terminal names each call: haumea ask --offline --plugin <file> --allow <tool>=<tier>. With a model, give the tool a rule: haumea policy tool <tool> <tier>.`,
        };

    return {
        offline,
        logs: words.includes("--logs"),
        trace: words.includes("--trace"),
        plugins,
        allow,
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

/** The tiers of `--allow` on this process's command line. */
export const extraAllowances = (
    words: ReadonlyArray<string> = askWords()
): ReadonlyArray<Allowance> => {
    const options = askOptions(words);

    return "problem" in options ? [] : options.allow;
};

/** Whether this process runs the harness offline. */
export const OFFLINE = askWords().includes("--offline");

/** What the harness says at its start when it is offline. */
export const OFFLINE_NOTICE = `Offline: no model is called, and no model endpoint or key is needed. A built-in rule model accepts every message, and follows one syntax: ${OFFLINE_SYNTAX}. The Policy in force, the hooks, Approvals and the Journal are the real ones.\n\`haumea tools\` shows each tool's arguments, and \`haumea tools <name>\` a line to type here.`;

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
