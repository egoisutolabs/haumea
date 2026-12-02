// Owns the snapshot cache: private publication and verification of every cached file, the process leases that
// protect files needed by deferred imports, and the age-based collection of abandoned snapshots.
import {
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { digestBytes, readTrustLock, type TrustRecord } from "../trust.ts";

// Process leases that protect snapshot files needed by deferred imports.

const imported = new Set<string>();
const markers = new Set<string>();

process.once("exit", () => {
    for (const marker of markers) rmSync(marker, { force: true });
});

/** Retain imported trees until this process exits, including during another process's cleanup. */
export const retainSnapshot = (snapshot: string): void => {
    const canonical = realpathSync(snapshot);

    const marker = join(
        dirname(canonical),
        `.in-use-${process.pid}-${basename(canonical)}`
    );

    writeFileSync(marker, "", { mode: 0o600 });
    markers.add(marker);
    imported.add(canonical);
};

const alive = (pid: number): boolean => {
    try {
        process.kill(pid, 0);

        return true;
    } catch (error) {
        return !(
            error instanceof Error &&
            "code" in error &&
            error.code === "ESRCH"
        );
    }
};

/** Read live process leases and discard only markers whose process no longer exists. */
export const snapshotOwners = (root: string): ReadonlySet<string> => {
    const kept = new Set(imported);

    for (const name of readdirSync(root)) {
        const match = /^\.in-use-([1-9][0-9]*)-([a-f0-9]{64})$/.exec(name);

        if (match === null) continue;
        const marker = join(root, name);

        if (!lstatSync(marker, { throwIfNoEntry: false })?.isFile()) continue;

        if (alive(Number(match[1])))
            kept.add(join(realpathSync(root), match[2]!));
        else rmSync(marker, { force: true });
    }

    return kept;
};

// Private snapshot publication and verification of every cached file.

/** Name a snapshot independently of the lock's JSON key order. */
export const snapshotHash = (record: TrustRecord): string =>
    digestBytes(
        Buffer.from(
            JSON.stringify({
                files: Object.entries(record.files).sort(([left], [right]) =>
                    left.localeCompare(right)
                ),
                version: record.version,
            })
        )
    );

/** Make a private real directory; never follow a replaced directory symlink. */
export const snapshotDirectory = (directory: string): void => {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = lstatSync(directory);

    if (!stat.isDirectory() || (stat.mode & 0o777) !== 0o700)
        throw new Error(
            `Plugin snapshot must be a private real directory: ${directory}`
        );
};

const matches = (root: string, files: ReadonlyMap<string, Buffer>): boolean => {
    const remaining = new Set(files.keys());

    const visit = (directory: string): boolean => {
        const stat = lstatSync(directory);

        if (!stat.isDirectory() || (stat.mode & 0o777) !== 0o700) return false;

        for (const name of readdirSync(directory)) {
            // Dependencies are outside approval and are checked by their link owner.
            if (name === "node_modules") continue;
            const file = join(directory, name);
            const stat = lstatSync(file);

            if (stat.isDirectory()) {
                if (!visit(file)) return false;
                continue;
            }

            const key = relative(root, file);
            const expected = files.get(key);

            if (
                !stat.isFile() ||
                (stat.mode & 0o777) !== 0o600 ||
                expected === undefined ||
                !readFileSync(file).equals(expected)
            )
                return false;
            remaining.delete(key);
        }

        return true;
    };

    return visit(root) && remaining.size === 0;
};

/** Reuse only an exact private copy. Publish newly captured bytes with one rename. */
export const cachedSnapshot = (
    config: string,
    hash: string,
    files: ReadonlyMap<string, Buffer>
): string => {
    const state = join(dirname(config), "state");
    mkdirSync(state, { recursive: true, mode: 0o700 });

    if (!lstatSync(state).isDirectory())
        throw new Error(
            `Plugin snapshot state must be a real directory: ${state}`
        );
    const root = join(state, ".plugin-snapshots");
    snapshotDirectory(root);
    const snapshot = join(root, hash);

    if (lstatSync(snapshot, { throwIfNoEntry: false }) !== undefined) {
        if (!matches(snapshot, files))
            throw new Error(
                `Plugin snapshot bytes or permissions changed: ${snapshot}. Remove it after stopping processes that use it, then retry.`
            );

        return snapshot;
    }

    const temporary = mkdtempSync(join(root, ".pending-"));

    try {
        for (const [name, bytes] of files) {
            const target = join(temporary, name);
            snapshotDirectory(dirname(target));
            writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
        }

        try {
            renameSync(temporary, snapshot);
        } catch (error) {
            if (
                lstatSync(snapshot, { throwIfNoEntry: false }) === undefined ||
                !matches(snapshot, files)
            )
                throw error;
        }

        return snapshot;
    } finally {
        rmSync(temporary, { recursive: true, force: true });
    }
};

// Process retention and age-based collection of abandoned plugin snapshots.

const DAY = 86_400_000;
const hashName = /^[a-f0-9]{64}$/;

/** Remove old trees absent from the current lock, except trees leased by a live process. */
export const cleanSnapshots = (config: string, now = Date.now()): void => {
    const state = join(dirname(config), "state");

    if (!lstatSync(state, { throwIfNoEntry: false })?.isDirectory()) return;
    const records = Object.values(readTrustLock(config).plugins);

    const current = new Set(
        records.flatMap((record) => [
            snapshotHash(record),
            digestBytes(Buffer.from(JSON.stringify(record))),
        ])
    );

    const remove = (tree: string, kept: ReadonlySet<string>) => {
        const stat = lstatSync(tree, { throwIfNoEntry: false });

        if (
            !stat?.isDirectory() ||
            current.has(basename(tree)) ||
            now - stat.mtimeMs <= DAY ||
            kept.has(realpathSync(tree))
        )
            return;
        rmSync(tree, { recursive: true, force: true });
    };

    for (const entry of readdirSync(state, { withFileTypes: true })) {
        if (
            !entry.isDirectory() ||
            !(
                entry.name === ".plugin-snapshots" ||
                /^\.plugin-[a-zA-Z0-9]{6}$/.test(entry.name)
            )
        )
            continue;
        const root = resolve(state, entry.name);

        const kept = snapshotOwners(root);

        for (const name of readdirSync(root)) {
            if (
                hashName.test(name) ||
                (entry.name === ".plugin-snapshots" &&
                    name.startsWith(".pending-"))
            )
                remove(join(root, name), kept);
        }

        if (
            entry.name !== ".plugin-snapshots" &&
            readdirSync(root).length === 0
        )
            rmSync(root, { recursive: true });
    }
};
