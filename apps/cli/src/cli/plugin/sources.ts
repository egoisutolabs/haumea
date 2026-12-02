// Where an installed plugin package came from when it is not an npm registry: a local folder, to try a package
// before it is published, or a git repository. The home keeps one record for each such package
// (`plugin-sources.json`): the folder with a hash of the installed files, or the repository with the commit that
// was installed. `plugin check` compares against it, and `plugin update` installs from the same place again.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { Predicate, Schema } from "effect";
import { Problem } from "../problem.ts";
import { Fields, readSetup, writeSetup } from "../setup-file.ts";

/** A package installed from a folder: where the folder is, and the hash of the files that were installed. */
const Local = Schema.Struct({
    kind: Schema.Literal("local"),
    path: Schema.String,
    hash: Schema.String,
});

/** A package installed from git: the repository, the branch or tag that was asked for, and the commit installed. */
const Git = Schema.Struct({
    kind: Schema.Literal("git"),
    url: Schema.String,
    ref: Schema.optionalKey(Schema.String),
    commit: Schema.optionalKey(Schema.String),
});

const Source = Schema.Union([Local, Git]);

/** A record while it is built: its optional parts are added one by one. */
type Writable<Record> = { -readonly [Key in keyof Record]: Record[Key] };

/** Where one package came from. */
export type PackageSource = typeof Source.Type;

/** The record of a package installed from git. A ref or a commit that is not known is left out. */
export const gitSource = (
    url: string,
    ref: string | undefined,
    commit: string | undefined
): PackageSource => {
    const source: Writable<typeof Git.Type> = { kind: "git", url };

    if (ref !== undefined) source.ref = ref;

    if (commit !== undefined) source.commit = commit;

    return source;
};

const Sources = Schema.Record(Schema.String, Source);

const sourcesFile = (directory: string): string =>
    join(directory, "plugin-sources.json");

/** The recorded sources of a home, by package name. No file: none. */
export const packageSources = (
    directory: string
): Readonly<Record<string, PackageSource>> => {
    const read = Schema.decodeUnknownOption(Sources)(
        readSetup(sourcesFile(directory)) ?? {}
    );

    return read._tag === "Some" ? read.value : {};
};

/** Record where a package came from, or with no source forget it. */
export const recordSource = (
    directory: string,
    name: string,
    source?: PackageSource
): void => {
    const { [name]: _earlier, ...others } = packageSources(directory);

    if (source === undefined && !existsSync(sourcesFile(directory))) return;

    writeSetup(
        sourcesFile(directory),
        Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(
            source === undefined ? others : { ...others, [name]: source }
        )
    );
};

/** What a person gave to `haumea plugin add`: an npm name, a folder, or a git repository. */
export type InstallSpec =
    | { readonly kind: "npm"; readonly spec: string }
    | { readonly kind: "local"; readonly path: string; readonly name: string }
    | {
          readonly kind: "git";
          readonly url: string;
          readonly ref: string | undefined;
      };

const GIT_URL =
    /^(git\+|git@|ssh:\/\/|git:\/\/|https?:\/\/.+\.git(?:[#@].*)?$)/;

/** Split `url@ref` or `url#ref`. An `@` before the last `/` or `:` belongs to the address (`git@host:...`). */
const gitSpec = (text: string) => {
    const hash = text.lastIndexOf("#");

    if (hash > 0)
        return { url: text.slice(0, hash), ref: text.slice(hash + 1) };

    const at = text.lastIndexOf("@");

    return at > Math.max(text.lastIndexOf("/"), text.lastIndexOf(":"))
        ? { url: text.slice(0, at), ref: text.slice(at + 1) }
        : { url: text, ref: undefined };
};

const packageName = (folder: string): string => {
    const manifest = join(folder, "package.json");

    const read = Schema.decodeUnknownOption(
        Schema.Struct({ name: Schema.String })
    )(existsSync(manifest) ? readSetup(manifest) : undefined);

    if (read._tag === "None")
        throw new Problem(
            `${folder} is not a package: it has no package.json with a \`name\`. \`haumea plugin new <name> --package\` writes one.`
        );

    return read.value.name;
};

const isJsonObject = Schema.is(Fields);

/** The code files that a part of `exports` or `main` names: each condition but `types`, which is for an editor. */
const filesOf = (value: Schema.Json | undefined): ReadonlyArray<string> => {
    if (Predicate.isString(value)) return [value];

    if (Array.isArray(value)) return value.flatMap(filesOf);

    if (!isJsonObject(value)) return [];

    return Object.entries(value).flatMap(([key, inner]) =>
        key === "types" ? [] : filesOf(inner)
    );
};

/** The two fields of a package's manifest that name its main entry. */
const Entry = Schema.Struct({
    exports: Schema.optionalKey(Schema.Json),
    main: Schema.optionalKey(Schema.Json),
});

/** The code files that the main entry of a package names: `exports` of `.` and `main`. */
const entryFiles = (manifest: Fields | undefined): ReadonlyArray<string> => {
    const read = Schema.decodeUnknownOption(Entry)(manifest);

    if (read._tag === "None") return [];

    const { exports, main } = read.value;

    // `exports` with paths as keys names the main entry under ".", and other entries that haumea does not import.
    const root =
        isJsonObject(exports) &&
        Object.keys(exports).some((key) => key.startsWith("."))
            ? exports["."]
            : exports;

    return [...filesOf(root), ...filesOf(main)].filter(
        (file) => file.startsWith("./") && !file.includes("*")
    );
};

/**
 * Refuse a folder whose package names an entry file that is not there, most often because it was not built: npm
 * would install it, and haumea could not import it. One sentence says what to do.
 */
export const refuseUnbuilt = (folder: string): void => {
    const manifest = join(folder, "package.json");

    const missing = entryFiles(
        existsSync(manifest) ? readSetup(manifest) : undefined
    ).filter((file) => !existsSync(join(folder, file)));

    if (missing.length > 0)
        throw new Problem(
            `The package in ${folder} names ${missing.join(", ")} as its entry, and the folder has no such file: build it first (such as \`npm run build\` there), then run this command again.`
        );
};

/** Read what a person gave to `haumea plugin add`. A folder is told by its path, a repository by its address. */
export const installSpec = (spec: string, cwd: string): InstallSpec => {
    if (spec.startsWith("git:") && !spec.startsWith("git://"))
        return { kind: "git", ...gitSpec(spec.slice(4)) };

    if (GIT_URL.test(spec)) return { kind: "git", ...gitSpec(spec) };

    const path = resolve(
        cwd,
        spec.startsWith("~/") ? join(homedir(), spec.slice(2)) : spec
    );

    const pathLike = /^(\.{1,2}(\/|$)|\/|~\/)/.test(spec);

    if (pathLike && !existsSync(path)) throw new Problem(`No folder ${path}.`);

    return pathLike || (existsSync(path) && statSync(path).isDirectory())
        ? { kind: "local", path, name: packageName(path) }
        : { kind: "npm", spec };
};

/** The address as npm takes it: `git+https://host/repo.git#ref`. */
export const npmGitSpec = (url: string, ref: string | undefined): string => {
    const address =
        url.startsWith("git+") || url.startsWith("git@") ? url : `git+${url}`;

    return ref === undefined ? address : `${address}#${ref}`;
};

const filesUnder = (directory: string): ReadonlyArray<string> =>
    readdirSync(directory, { withFileTypes: true })
        .toSorted((left, right) => left.name.localeCompare(right.name))
        .flatMap((entry) => {
            const path = join(directory, entry.name);

            if (entry.isDirectory())
                return entry.name === "node_modules" ? [] : filesUnder(path);

            return entry.isFile() ? [path] : [];
        });

/** One hash over the names and the contents of an installed package's files, without its own dependencies. */
export const installedHash = (directory: string, name: string): string => {
    const root = join(directory, "node_modules", name);
    const hash = createHash("sha256");

    for (const file of filesUnder(root)) {
        hash.update(`${relative(root, file)}\0`);
        hash.update(readFileSync(file));
        hash.update("\0");
    }

    return hash.digest("hex");
};

const Lock = Schema.Struct({
    packages: Schema.Record(
        Schema.String,
        Schema.Struct({ resolved: Schema.optionalKey(Schema.String) })
    ),
});

/** The commit npm installed for a git package, from its lock file. Nothing when the lock does not say. */
export const installedCommit = (
    directory: string,
    name: string
): string | undefined => {
    const read = Schema.decodeUnknownOption(Lock)(
        readSetup(join(directory, "package-lock.json"))
    );

    const resolved =
        read._tag === "Some"
            ? read.value.packages[`node_modules/${name}`]?.resolved
            : undefined;

    return /#([0-9a-f]{7,40})$/.exec(resolved ?? "")?.[1];
};

/** The names of the dependencies in the home's `package.json`, with what npm recorded for each. */
export const dependencies = (
    directory: string
): Readonly<Record<string, string>> => {
    const read = Schema.decodeUnknownOption(
        Schema.Record(Schema.String, Schema.String)
    )(readSetup(join(directory, "package.json"))?.["dependencies"] ?? {});

    return read._tag === "Some" ? read.value : {};
};
