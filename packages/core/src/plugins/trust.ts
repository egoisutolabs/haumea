// Owns the trust lock: its format and atomic replacement, the bytes captured for one trust check, their
// fingerprints, and the comparison of discovered plugins with the operator's approvals. No plugin code runs here.
import { Schema } from "effect";
import { createHash, randomUUID } from "node:crypto";
import {
    existsSync,
    lstatSync,
    readdirSync,
    readFileSync,
    realpathSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { PluginEntry } from "./files.ts";

// The lock format, and the atomic replacement of a complete lock file.

const Digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));

const Record = Schema.Struct({
    files: Schema.Record(Schema.String, Digest),
    version: Schema.optionalKey(Schema.String),
});

const Lock = Schema.Struct({
    version: Schema.Literal(1),
    plugins: Schema.Record(Schema.String, Record),
});

/** The files and version a person accepted for one plugin origin. */
export type TrustRecord = typeof Record.Type;

/** The lock lives next to the config, even when the config has a custom name. */
export const trustLockPath = (config: string): string =>
    join(dirname(config), "plugins.lock.json");

/** Read the lock strictly. A missing lock means that no plugins were trusted. */
export const readTrustLock = (config: string): typeof Lock.Type => {
    const file = trustLockPath(config);

    if (!existsSync(file)) return { version: 1, plugins: {} };

    try {
        return Schema.decodeUnknownSync(Schema.fromJsonString(Lock), {
            onExcessProperty: "error",
        })(readFileSync(file, "utf8"));
    } catch (error) {
        throw new Error(
            `Cannot read plugin trust lock ${file}: ${String(error)}`
        );
    }
};

/** Keep existing approvals and publish all selected approvals in one rename. */
export const writeTrustLock = (
    config: string,
    records: Readonly<Record<string, TrustRecord>>
): void => {
    const before = readTrustLock(config);
    const file = trustLockPath(config);
    const temporary = `${file}.${randomUUID()}.tmp`;

    try {
        writeFileSync(
            temporary,
            `${JSON.stringify({ version: 1, plugins: { ...before.plugins, ...records } }, null, 4)}\n`,
            { flag: "wx", mode: 0o600 }
        );
        renameSync(temporary, file);
    } finally {
        rmSync(temporary, { force: true });
    }
};

// Package manifest lookup for inventory and trust, including package subpaths.

const Manifest = Schema.Struct({
    name: Schema.optionalKey(Schema.String),
    version: Schema.String,
});

/** Find the owning manifest without requiring it to be a public package export. */
export const packageManifest = (origin: string, file: string) => {
    const name = origin.startsWith("@")
        ? origin.split("/").slice(0, 2).join("/")
        : origin.split("/")[0];

    let directory = dirname(file);

    while (true) {
        const manifest = join(directory, "package.json");

        if (existsSync(manifest)) {
            const bytes = readFileSync(manifest);

            const decoded = Schema.decodeUnknownOption(
                Schema.fromJsonString(Manifest)
            )(bytes.toString("utf8"));

            if (
                decoded._tag === "Some" &&
                (decoded.value.name === name ||
                    directory.endsWith(`/node_modules/${name}`))
            )
                return {
                    manifest,
                    directory,
                    bytes,
                    version: decoded.value.version,
                };
        }

        const parent = dirname(directory);

        if (parent === directory) return undefined;
        directory = parent;
    }
};

// The bytes of one trust check, so snapshot writes never reread plugin files.

/** Use config-relative keys so moving a setup does not revoke its approvals. */
export const trustKey = (config: string, origin: string): string =>
    isAbsolute(origin) ? `./${relative(dirname(config), origin)}` : origin;

/** Hash captured bytes rather than a path that could change. */
export const digestBytes = (bytes: Uint8Array): string =>
    createHash("sha256").update(bytes).digest("hex");

const walk = (directory: string, bytes: Map<string, Buffer>): void => {
    for (const name of readdirSync(directory).sort()) {
        if (name === "node_modules") continue;
        const file = join(directory, name);
        const stat = lstatSync(file);

        if (stat.isDirectory()) walk(file, bytes);
        else if (stat.isFile()) {
            if (!bytes.has(file)) bytes.set(file, readFileSync(file));
        } else
            throw new Error(
                `Cannot snapshot package file ${file}: symlinks and special files are not supported.`
            );
    }
};

/** Capture the entry, or the whole package except node_modules in required mode. */
export const capturePlugin = (
    config: string,
    entry: PluginEntry,
    wholePackage: boolean
) => {
    const file = entry.file;

    if (file === undefined)
        throw new Error(`No resolved file for plugin ${entry.origin}.`);
    const bytes = new Map<string, Buffer>([[file, readFileSync(file)]]);

    const owner = isAbsolute(entry.origin)
        ? undefined
        : packageManifest(entry.origin, file);

    if (!isAbsolute(entry.origin) && owner === undefined)
        throw new Error(
            `No package.json with a version for plugin ${entry.origin} (${file}).`
        );

    if (owner !== undefined) {
        bytes.set(owner.manifest, owner.bytes);

        if (wholePackage) walk(owner.directory, bytes);
    }

    const record: TrustRecord = {
        files: Object.fromEntries(
            [...bytes].map(([path, content]) => [
                trustKey(config, path),
                digestBytes(content),
            ])
        ),
    };

    return {
        file,
        root: owner?.directory,
        bytes,
        record:
            owner === undefined
                ? record
                : { ...record, version: owner.version },
    };
};

// Fingerprints of captured plugin files, made without importing their code.

/** Hash the entry and manifest, or the whole package when required. */
export const fingerprintPlugin = (
    config: string,
    entry: PluginEntry,
    wholePackage = false
): TrustRecord => capturePlugin(config, entry, wholePackage).record;

/** Give staged approvals the paths they will have after the package tree moves. */
export const relocateFingerprint = (
    record: TrustRecord,
    from: string,
    to: string
): TrustRecord => {
    const source = realpathSync(dirname(from));
    const target = realpathSync(dirname(to));

    return {
        ...record,
        files: Object.fromEntries(
            Object.entries(record.files).map(([key, hash]) => [
                trustKey(
                    to,
                    resolve(
                        target,
                        relative(source, resolve(dirname(from), key))
                    )
                ),
                hash,
            ])
        ),
    };
};

// The comparison of discovered plugins with the operator's approvals.

/** Trust is opt-in. Required mode refuses new and changed plugin files. */
export const PluginTrust = Schema.Literals(["off", "warn", "required"]);

/** One plugin's current approval status and the files that need review. */
export interface TrustStatus {
    readonly entry: PluginEntry;
    readonly status: "trusted" | "changed" | "new";
    readonly files: ReadonlyArray<string>;
}

/** Inspect each entry against the same lock snapshot. */
export const pluginTrustStatus = (
    config: string,
    entries: ReadonlyArray<PluginEntry>
): ReadonlyArray<TrustStatus> => {
    const lock = readTrustLock(config);

    return entries.map((entry) => {
        const current = fingerprintPlugin(
            config,
            entry,
            trustMode(config) === "required"
        );

        const saved = lock.plugins[trustKey(config, entry.origin)];

        const keys = new Set([
            ...Object.keys(current.files),
            ...Object.keys(saved?.files ?? {}),
        ]);

        const files = [...keys].filter(
            (file) => current.files[file] !== saved?.files[file]
        );

        const status =
            saved === undefined
                ? "new"
                : files.length > 0 || current.version !== saved.version
                  ? "changed"
                  : "trusted";

        return { entry, status, files };
    });
};

/** Record only the selected plugins; unrelated changed files stay untrusted. */
export const trustPlugins = (
    config: string,
    entries: ReadonlyArray<PluginEntry>
): void =>
    writeTrustLock(
        config,
        Object.fromEntries(
            entries.map((entry) => [
                trustKey(config, entry.origin),
                fingerprintPlugin(
                    config,
                    entry,
                    trustMode(config) === "required"
                ),
            ])
        )
    );

/** Name the affected files and the command that accepts reviewed bytes. */
export const trustMessage = (found: TrustStatus): string =>
    `Plugin ${found.entry.origin} is ${found.status}: ${found.files.join(", ") || found.entry.file}. Review it, then run \`haumea plugin trust\` with the same config.`;

const Settings = Schema.Struct({
    pluginTrust: Schema.optionalKey(PluginTrust),
});

/** Read only the trust option; diagnostics do not need model secrets. */
export const trustMode = (config: string): typeof PluginTrust.Type =>
    existsSync(config)
        ? (Schema.decodeUnknownSync(Schema.fromJsonString(Settings))(
              readFileSync(config, "utf8")
          ).pluginTrust ?? "off")
        : "off";
