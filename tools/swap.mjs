// Replace the files of a directory so that nobody who reads it meanwhile finds a file gone. A `haumea` command
// that runs from this checkout loads some hundred files of `dist` one after another; a build that removed `dist`
// first, or that moved the directory away and a new one in, left it a moment in which a file was not there.
//
// The new tree is made complete beside the directory. Then each file that differs moves to its place by a rename,
// which replaces the old file in one step; a file that did not change is not touched; and a file the new tree
// does not have is removed last. A command that starts in those few milliseconds can read an old file beside a
// new one, as it can after any change of the sources. It never finds a file missing.
import {
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    rmdirSync,
    statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

/** A staging tree this old belongs to a build that no longer runs. */
const LEFT_BEHIND_MS = 10 * 60_000;

/**
 * Every file under a directory, as a path from it. No directory: no file.
 * @param {string} directory
 * @returns {ReadonlyArray<string>}
 */
const filesOf = (directory) => {
    try {
        return readdirSync(directory, { recursive: true, withFileTypes: true })
            .filter((entry) => entry.isFile())
            .map((entry) =>
                join(entry.parentPath, entry.name).slice(directory.length + 1)
            );
    } catch (error) {
        if (error?.code === "ENOENT") return [];

        throw error;
    }
};

/**
 * Whether two files hold the same bytes. A file that is not there is not the same.
 * @param {string} left
 * @param {string} right
 */
const same = (left, right) => {
    try {
        return readFileSync(left).equals(readFileSync(right));
    } catch {
        return false;
    }
};

/**
 * Remove the directories under `directory` that hold nothing, deepest first.
 * @param {string} directory
 */
const pruneEmpty = (directory) => {
    const folders = readdirSync(directory, {
        recursive: true,
        withFileTypes: true,
    })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(entry.parentPath, entry.name))
        .toSorted((left, right) => right.length - left.length);

    for (const folder of folders)
        if (readdirSync(folder).length === 0) rmdirSync(folder);
};

/**
 * Fill a new directory with `fill`, then make `target` hold exactly its files. When `fill` throws, `target` stays
 * as it was.
 * @param {string} target The directory to replace, such as a package's `dist`.
 * @param {(directory: string) => void} fill Writes the complete new tree into the directory it is given.
 */
export const replaceDirectory = (target, fill) => {
    // Under `node_modules` of the package: on the same disk, so a rename moves no bytes, and no tool reads it.
    const staging = join(dirname(target), "node_modules", ".build");
    const fresh = join(staging, `${basename(target)}-${process.pid}`);

    mkdirSync(staging, { recursive: true });

    // What a build that was cut left behind. A build that runs now beside this one is younger, and stays.
    for (const name of readdirSync(staging)) {
        const left = join(staging, name);

        if (Date.now() - statSync(left).mtimeMs > LEFT_BEHIND_MS)
            rmSync(left, { recursive: true, force: true });
    }

    mkdirSync(fresh, { recursive: true });

    try {
        fill(fresh);

        const before = new Set(filesOf(target));
        const after = filesOf(fresh);

        // A file that is new comes first: a changed file may import it.
        const ordered = [
            ...after.filter((file) => !before.has(file)),
            ...after.filter((file) => before.has(file)),
        ];

        for (const file of ordered) {
            if (same(join(fresh, file), join(target, file))) continue;

            mkdirSync(dirname(join(target, file)), { recursive: true });
            renameSync(join(fresh, file), join(target, file));
        }

        const kept = new Set(after);

        for (const file of before)
            if (!kept.has(file)) rmSync(join(target, file), { force: true });

        pruneEmpty(target);
    } finally {
        rmSync(fresh, { recursive: true, force: true });
    }
};
