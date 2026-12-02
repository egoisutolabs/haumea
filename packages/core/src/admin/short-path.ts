// Owns the short form of a path that the dashboard shows: the home directory as `~`, and the directory of the
// config file as `…`. The whole path stays in the answer beside it, for a hint.
import { homedir } from "node:os";
import { dirname, isAbsolute, sep } from "node:path";
import { configPath } from "../app/home.ts";

/** The directories a short path is told from. */
export interface Places {
    /** The home directory of the person who runs haumea. */
    readonly home: string;
    /** The directory of the config file. */
    readonly config: string;
}

/** The directories of this process. */
const here = (): Places => ({
    home: homedir(),
    config: dirname(configPath(process.env, process.cwd())),
});

// The part of `path` under `directory`, or nothing when it is not inside it.
const under = (path: string, directory: string): string | undefined =>
    directory !== "" && directory !== sep && path.startsWith(directory + sep)
        ? path.slice(directory.length + 1)
        : undefined;

/** A path with the home directory as `~`. A path outside it stays whole. */
export const homeShort = (path: string, home = homedir()): string => {
    const rest = under(path, home);

    return rest === undefined ? path : `~/${rest}`;
};

/**
 * A plugin's origin, short: a file of the config directory as `…/plugins/x.mjs`, another file of the home
 * directory as `~/…`. A package name and a path outside both stay as they are.
 */
export const shortPath = (path: string, places: Places = here()): string => {
    if (!isAbsolute(path)) return path;

    const rest = under(path, places.config);

    return rest === undefined ? homeShort(path, places.home) : `…/${rest}`;
};
