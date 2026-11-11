// Where a person's setup of haumea lives: one home directory with the config, the secrets and the state.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import type { HaumeaConfigValue } from "./config-schema.ts";

type Env = Readonly<Record<string, string | undefined>>;

/** The name of the config file, in the home directory or in the directory haumea is started from. */
export const CONFIG_FILE = "haumea.json";

/** The name of the secrets file, next to the config. */
export const SECRETS_FILE = ".env";

/** The directory of the installed package: the prompts and the dashboard's page are in it. */
export const PACKAGE_ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** The home directory: `HAUMEA_HOME`, or `haumea` in the config directory of the person (`~/.config/haumea`). */
export const homeDir = (env: Env): string =>
    env["HAUMEA_HOME"] ??
    join(env["XDG_CONFIG_HOME"] ?? join(homedir(), ".config"), "haumea");

/**
 * The config file haumea reads: `HAUMEA_CONFIG`, or `haumea.json` in the directory it is started from (a checkout
 * or a container), or the one of the home directory.
 */
export const configPath = (env: Env, cwd: string): string => {
    const named = env["HAUMEA_CONFIG"];

    if (named !== undefined && named !== "") return resolve(cwd, named);

    const local = join(cwd, CONFIG_FILE);

    return existsSync(local) ? local : join(homeDir(env), CONFIG_FILE);
};

/** The secrets of the file next to the config, by name. No file: none. */
export const secretsAt = (directory: string): ReadonlyMap<string, string> => {
    const secrets = new Map<string, string>();

    try {
        const parsed = parseEnv(
            readFileSync(join(directory, SECRETS_FILE), "utf8")
        );

        for (const [name, value] of Object.entries(parsed))
            if (value !== undefined) secrets.set(name, value);
    } catch {
        // No secrets file: every secret comes from the environment.
    }

    return secrets;
};

/** The environment with the secrets file under it: a variable that is already set wins. */
export const withSecrets = (env: Env, directory: string) => {
    const all = new Map(secretsAt(directory));

    for (const [name, value] of Object.entries(env))
        if (value !== undefined) all.set(name, value);

    return Object.fromEntries(all);
};

const under = (directory: string, path: string) =>
    isAbsolute(path) ? path : join(directory, path);

/** Where the state is when the config names no `state.path`, from the config file's directory. */
export const DEFAULT_STATE = "state/haumea.db";

/** The state file of a config file: `path` as the config gives it, or `state/haumea.db`, next to the config. */
export const stateFile = (file: string, path: string | undefined): string =>
    under(dirname(file), path ?? DEFAULT_STATE);

/** A prompt: the named file, or the person's own copy in `prompts/` next to the config, or the package's. */
const promptAt = (
    directory: string,
    named: string | undefined,
    file: string
): string => {
    if (named !== undefined) return under(directory, named);

    const own = join(directory, "prompts", file);

    return existsSync(own) ? own : join(PACKAGE_ROOT, "prompts", file);
};

const PLUGIN_FILE = /\.(?:m?js|ts)$/;

/**
 * The plugin files of a config: the ones it names (a path, or a package installed next to the config), then every
 * file of `plugins/` next to it, in name order.
 */
export const pluginFiles = (
    file: string,
    named: ReadonlyArray<string>
): ReadonlyArray<string> => {
    const directory = dirname(file);
    const own = join(directory, "plugins");

    const found = existsSync(own)
        ? readdirSync(own)
              .filter((name) => PLUGIN_FILE.test(name))
              .sort()
              .map((name) => join(own, name))
        : [];

    const resolved = named.map((name) =>
        name.startsWith(".") || isAbsolute(name)
            ? under(directory, name)
            : createRequire(file).resolve(name)
    );

    return [...new Set([...resolved, ...found])];
};

/**
 * The config with every path made absolute. A path in the file is relative to the file, not to the directory
 * haumea is started from, so `haumea serve` works from anywhere. The state's default is `state/haumea.db`.
 */
export const located = (
    config: HaumeaConfigValue,
    file: string
): HaumeaConfigValue => {
    const directory = dirname(file);

    const assessor =
        config.assessment?.implementation === "model"
            ? "assessor.md"
            : "orchestrator.md";

    const base = {
        ...config,
        state: {
            ...config.state,
            path: stateFile(file, config.state?.path),
        },
        assessment: {
            ...config.assessment,
            prompt: promptAt(directory, config.assessment?.prompt, assessor),
        },
        agents: {
            ...config.agents,
            prompt: promptAt(directory, config.agents?.prompt, "worker.md"),
        },
        plugins: pluginFiles(file, config.plugins ?? []),
    };

    return config.scripts === undefined
        ? base
        : { ...base, scripts: { path: under(directory, config.scripts.path) } };
};
