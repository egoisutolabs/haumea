// What every command gets: where it runs, where it prints, and the setup files it works on.
import { dirname } from "node:path";
import { configPath, stateFile } from "@haumea/core/app/home.ts";
import { Predicate } from "effect";
import { Problem } from "./problem.ts";
import type { System } from "./service.ts";
import { readSetup, type Fields } from "./setup-file.ts";

export { Problem } from "./problem.ts";

export interface Context {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly cwd: string;
    readonly say: (text: string) => void;
    /** Read a secret that the person types or pipes in. */
    readonly readSecret: (question: string) => Promise<string>;
    /** Ask the person at the terminal one question. Absent when no person is there (a pipe, a script). */
    readonly ask?: (question: string) => Promise<string>;
    /** The computer, for `haumea service`. */
    readonly system?: System;
}

/** The config file of this context and its directory. */
export const paths = (context: Context) => {
    const config = configPath(context.env, context.cwd);

    return { config, directory: dirname(config) };
};

/** The config file as it is written. No file is a Problem that names `haumea init`. */
export const setupOf = (context: Context): Fields => {
    const { config } = paths(context);
    const setup = readSetup(config);

    if (setup === undefined)
        throw new Problem(`No config at ${config}. Run \`haumea init\` first.`);

    return setup;
};

/** The state file of this context: `state.path` of the config when it names one, or the default in the home. */
export const statePathOf = (context: Context): string => {
    const { config } = paths(context);
    const state = readSetup(config)?.["state"];

    return stateFile(
        config,
        Predicate.isObject(state) && Predicate.isString(state["path"])
            ? state["path"]
            : undefined
    );
};

/** The options (`--name value`, repeatable) and the other words of a command line. `--` ends the options. */
export const parse = (words: ReadonlyArray<string>) => {
    const options = new Map<string, Array<string>>();
    const rest: Array<string> = [];
    const split = words.indexOf("--");
    const head = split === -1 ? words : words.slice(0, split);

    for (let index = 0; index < head.length; index++) {
        const word = head[index] ?? "";

        if (!word.startsWith("--")) {
            rest.push(word);
            continue;
        }

        const next = head[index + 1];
        const flag = next === undefined || next.startsWith("--");

        options.set(word.slice(2), [
            ...(options.get(word.slice(2)) ?? []),
            flag ? "" : next,
        ]);

        if (!flag) index++;
    }

    return {
        options,
        rest,
        after: split === -1 ? [] : words.slice(split + 1),
    };
};

/** `KEY=value` pairs as an object. A pair without `=` is a Problem. */
export const pairs = (items: ReadonlyArray<string>): Record<string, string> =>
    Object.fromEntries(
        items.map((item) => {
            const at = item.indexOf("=");

            if (at < 1) throw new Problem(`Not KEY=value: ${item}`);

            return [item.slice(0, at), item.slice(at + 1)];
        })
    );
