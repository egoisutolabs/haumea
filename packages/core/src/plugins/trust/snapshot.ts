// Owns private snapshots built only from bytes that passed the required trust check: the resolution of their
// imports, the host-made links to external dependencies, and the snapshot of one plugin.
import { randomUUID } from "node:crypto";
import {
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readlinkSync,
    realpathSync,
    renameSync,
    rmSync,
    symlinkSync,
} from "node:fs";
import { createRequire, registerHooks } from "node:module";
import {
    dirname,
    extname,
    isAbsolute,
    join,
    relative,
    resolve,
    sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PluginEntry } from "../files.ts";
import {
    capturePlugin,
    digestBytes,
    readTrustLock,
    trustKey,
} from "../trust.ts";
import { cachedSnapshot, retainSnapshot, snapshotHash } from "./cache.ts";

// Import resolution from snapshots. External dependencies stay outside the lock.

/** Keep package imports inside their snapshot and reject relative imports from single files. */
export const snapshotImports = (
    snapshot: string,
    original: string,
    single: boolean,
    origin: string
): (() => void) => {
    const canonical = realpathSync(snapshot);
    const prefix = `${pathToFileURL(canonical).href}/`;

    const name = origin.startsWith("@")
        ? origin.split("/").slice(0, 2).join("/")
        : origin.split("/")[0];

    const hooks = registerHooks({
        resolve(specifier, context, next) {
            if (!context.parentURL?.startsWith(prefix))
                return next(specifier, context);

            if (single && specifier.startsWith("."))
                throw new Error(
                    "A single plugin file cannot use relative imports in required mode. Make it a package or one file."
                );

            if (
                !single &&
                (specifier === name || specifier.startsWith(`${name}/`))
            )
                return next(specifier, context);

            // Relative imports and package import maps resolve against captured files.
            if (
                specifier.startsWith(".") ||
                specifier.startsWith("#") ||
                isAbsolute(specifier) ||
                specifier.includes(":")
            )
                return next(specifier, context);
            const parent = fileURLToPath(context.parentURL);

            const source = single
                ? original
                : resolve(original, relative(canonical, parent));

            const found = next(specifier, {
                ...context,
                parentURL: pathToFileURL(source).href,
            });

            if (single || !found.url.startsWith("file:")) return found;
            const path = relative(original, fileURLToPath(found.url));

            // Self-references through package exports use the same captured package.
            if (
                path.startsWith(`..${sep}`) ||
                isAbsolute(path) ||
                path.split(sep).includes("node_modules")
            )
                return found;

            return {
                ...found,
                url: pathToFileURL(resolve(canonical, path)).href,
            };
        },
    });

    return () => {
        if (typeof hooks.deregister === "function") hooks.deregister();
        else
            process.emitWarning(
                "This Node platform cannot release plugin import hooks; they remain until process exit."
            );
    };
};

// Host-made dependency links, so deferred imports do not need permanent Node hooks.

const dependencies = (directory: string): ReadonlyArray<string> => {
    if (!existsSync(directory)) return [];

    return readdirSync(directory).flatMap((name) => {
        if (name.startsWith(".")) return [];

        return name.startsWith("@")
            ? readdirSync(join(directory, name)).map(
                  (child) => `${name}/${child}`
              )
            : [name];
    });
};

const privateDirectory = (directory: string): void => {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = lstatSync(directory);

    if (!stat.isDirectory() || (stat.mode & 0o777) !== 0o700)
        throw new Error(
            `Plugin dependency links need a private real directory: ${directory}`
        );
};

/** Link external dependencies in Node lookup order; never link captured package code to its source. */
export const linkSnapshotDependencies = (
    snapshot: string,
    original: string,
    root: string | undefined,
    files: ReadonlyArray<string>
): void => {
    const directories = new Set([root ?? dirname(original)]);

    if (root !== undefined)
        for (const file of files) {
            let directory = dirname(file);

            while (directory !== root) {
                if (existsSync(join(directory, "node_modules")))
                    directories.add(directory);
                directory = dirname(directory);
            }
        }

    const own = root === undefined ? undefined : realpathSync(root);

    for (const directory of directories) {
        const destination =
            root === undefined
                ? snapshot
                : join(snapshot, relative(root, directory));

        const lookup =
            createRequire(join(directory, "package.json")).resolve.paths(
                "haumea-dependency"
            ) ?? [];

        const taken = new Set<string>();

        for (const location of lookup)
            for (const name of dependencies(location)) {
                if (taken.has(name)) continue;
                const source = resolve(location, name);

                if (!existsSync(source)) continue;
                taken.add(name);

                // A package may import itself even without an exports field.
                const target =
                    own !== undefined && realpathSync(source) === own
                        ? snapshot
                        : source;

                const link = join(destination, "node_modules", name);
                privateDirectory(join(destination, "node_modules"));
                privateDirectory(dirname(link));
                const stat = lstatSync(link, { throwIfNoEntry: false });

                if (stat === undefined) symlinkSync(target, link, "dir");
                else if (!stat.isSymbolicLink())
                    throw new Error(`Plugin dependency link changed: ${link}`);
                else if (readlinkSync(link) !== target) {
                    const temporary = join(
                        dirname(link),
                        `.link-${randomUUID()}`
                    );

                    try {
                        symlinkSync(target, temporary, "dir");
                        renameSync(temporary, link);
                    } finally {
                        rmSync(temporary, { force: true });
                    }
                }
            }
    }
};

// The snapshot of one plugin.

/** Capture approved bytes and retain the import target for the process lifetime. */
export const snapshotPlugin = (
    config: string,
    entry: PluginEntry,
    approved = false
) => {
    const captured = capturePlugin(config, entry, true);
    const file = snapshotCaptured(config, entry, captured, approved);

    const snapshot =
        captured.root === undefined
            ? dirname(file)
            : file.slice(0, -relative(captured.root, captured.file).length - 1);

    linkSnapshotDependencies(snapshot, captured.file, captured.root, [
        ...captured.bytes.keys(),
    ]);
    retainSnapshot(snapshot);

    return {
        file,
        release: snapshotImports(
            snapshot,
            captured.root ?? captured.file,
            captured.root === undefined,
            entry.origin
        ),
    };
};

/** Verify and snapshot a captured read without touching the source files again. */
export const snapshotCaptured = (
    config: string,
    entry: PluginEntry,
    captured: ReturnType<typeof capturePlugin>,
    approved = false
): string => {
    const saved = readTrustLock(config).plugins[trustKey(config, entry.origin)];

    const keys = new Set([
        ...Object.keys(captured.record.files),
        ...Object.keys(saved?.files ?? {}),
    ]);

    const changed = [...keys].filter(
        (key) => captured.record.files[key] !== saved?.files[key]
    );

    if (
        !approved &&
        (saved === undefined ||
            changed.length > 0 ||
            saved.version !== captured.record.version)
    )
        throw new Error(
            `Plugin ${entry.origin} is ${saved === undefined ? "new" : "changed"}: ${changed.join(", ")}. Review it, then run \`haumea plugin trust\` with the same config.`
        );

    const files = new Map<string, Buffer>();
    let entryName = "";

    for (const [file, bytes] of captured.bytes) {
        const name =
            captured.root === undefined
                ? `${digestBytes(bytes)}${extname(file)}`
                : relative(captured.root, file);

        files.set(name, bytes);

        if (file === captured.file) entryName = name;
    }

    return join(
        cachedSnapshot(config, snapshotHash(captured.record), files),
        entryName
    );
};
