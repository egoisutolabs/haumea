// `haumea backup` and `haumea restore`: one archive of a home's config, plugins and state, and the way back.
// The state is copied by SQLite itself (`VACUUM INTO`), so a backup is safe while haumea serves: a live database
// file is never copied. The secrets file is not in the archive, and a restore never writes to a served home.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
    accessSync,
    chmodSync,
    constants,
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SECRETS_FILE } from "@haumea/core/app/home.ts";
import { lockFile, lockHolder } from "@haumea/core/store/state-lock.ts";
import { Schema } from "effect";
import { version } from "../package.ts";
import { parse, paths, Problem, statePathOf, type Context } from "./context.ts";
import { readSetup, referenced, storedSecrets } from "./setup-file.ts";
import { usageProblem } from "./usage.ts";

/** The file of the archive that says what it is. */
const MANIFEST = "haumea-backup.json";

/** Where the state is in an archive, whatever `state.path` the home has. */
const STATE = join("state", "haumea.db");

/** The data that plugins keep next to the state file, in the home and in an archive. */
const PLUGIN_DATA = "plugins";

/** What is in the home and not in an archive: secrets, the live state, what npm installs again, and logs. */
const LEFT_OUT = new Set([SECRETS_FILE, "state", "node_modules", "logs"]);

const Manifest = Schema.Struct({
    haumea: Schema.String,
    made: Schema.String,
    /** Whether the archive holds a state. A home that never served has none. */
    state: Schema.Boolean,
    /** The names of the secrets the config uses. Their values are not in the archive. */
    secrets: Schema.Array(Schema.String),
});

const tar = (args: ReadonlyArray<string>): void => {
    try {
        execFileSync("tar", [...args], { stdio: "pipe" });
    } catch (error) {
        throw new Problem(
            `The program \`tar\` failed, and haumea needs it for an archive: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`
        );
    }
};

/** A directory next to `beside` for the files of one run. It is removed when `use` ends. */
const staged = <A>(beside: string, use: (directory: string) => A): A => {
    const directory = join(dirname(beside), `.haumea-backup-${randomUUID()}`);

    mkdirSync(directory, { recursive: true, mode: 0o700 });

    try {
        return use(directory);
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
};

const stamp = (now: Date): string =>
    now.toISOString().slice(0, 19).replaceAll(":", "").replace("T", "-");

/** Copy the state with SQLite's own copy, which is whole while another process writes. */
const copyState = (from: string, to: string): void => {
    mkdirSync(dirname(to), { recursive: true });
    const database = new DatabaseSync(from, { readOnly: true });

    try {
        database.prepare("VACUUM INTO ?").run(to);
    } finally {
        database.close();
    }
};

/** The modes of a home, as `haumea init` makes it: the owner alone enters the directory and reads its files. */
const OWNER_DIRECTORY = 0o700;

const OWNER_FILE = 0o600;

/** Refuse a directory that is not there or that this user may not write, before anything is made in it. */
const writableDirectory = (directory: string): void => {
    if (!existsSync(directory) || !statSync(directory).isDirectory())
        throw new Problem(
            `No directory ${directory}. Make it first (mkdir -p ${directory}), or name a file in a directory that is there.`
        );

    try {
        accessSync(directory, constants.W_OK);
    } catch (error) {
        throw new Problem(
            `This user may not write in ${directory}. Name a file in a directory you may write, or give yourself write access to that one.`,
            { cause: error }
        );
    }
};

const backup = (context: Context, words: ReadonlyArray<string>): void => {
    const { rest } = parse(words);

    if (rest.length > 1) throw usageProblem(["backup", ...rest]);

    const { config, directory } = paths(context);
    const setup = readSetup(config);

    if (setup === undefined)
        throw new Problem(
            `No config at ${config}: there is nothing to back up.`
        );

    const state = statePathOf(context);
    const made = new Date();

    const file = resolve(
        context.cwd,
        rest[0] ?? `haumea-backup-${stamp(made)}.tar.gz`
    );

    if (existsSync(file))
        throw new Problem(
            `There is a file ${file} already. Name another file, or remove that one.`
        );

    writableDirectory(dirname(file));

    const secrets = referenced(setup);
    const serving = lockHolder(state);

    staged(file, (stage) => {
        for (const name of readdirSync(directory))
            if (
                !LEFT_OUT.has(name) &&
                !name.startsWith(".haumea-backup-") &&
                resolve(directory, name) !== file
            )
                cpSync(join(directory, name), join(stage, name), {
                    recursive: true,
                    // A state that `state.path` puts elsewhere in the home is not copied as a file either.
                    filter: (source) => !source.startsWith(state),
                });

        if (existsSync(state)) copyState(state, join(stage, STATE));

        // What plugins keep next to the state are plain files of theirs: they are copied as they are.
        if (existsSync(join(dirname(state), PLUGIN_DATA)))
            cpSync(
                join(dirname(state), PLUGIN_DATA),
                join(stage, "state", PLUGIN_DATA),
                { recursive: true }
            );

        writeFileSync(
            join(stage, MANIFEST),
            `${JSON.stringify(
                {
                    haumea: version(),
                    made: made.toISOString(),
                    state: existsSync(state),
                    secrets,
                } satisfies typeof Manifest.Type,
                null,
                4
            )}\n`
        );
        tar(["-czf", file, "-C", stage, "."]);
        // The archive holds the text of every message: the owner alone reads it, as the home.
        chmodSync(file, OWNER_FILE);
    });

    context.say(
        [
            `Wrote ${file} (${Math.max(1, Math.round(statSync(file).size / 1024))} KB): the config, the plugins with their data and ${existsSync(state) ? "the state (Tickets, Decisions, the Policy's revisions, the queues)" : "no state, since this home has not served yet"}.`,
            ...(serving === undefined
                ? []
                : [
                      `haumea serves this home (process ${serving}): the state in the archive is whole, as it was at this moment.`,
                  ]),
            `Not in it: the secrets file ${join(directory, SECRETS_FILE)}${secrets.length === 0 ? "" : ` (${secrets.join(", ")})`}. Keep the secrets where your team keeps secrets; after a restore, store each again with \`haumea secret set NAME\`.`,
            "Also not in it: installed plugin packages (`node_modules`), which npm installs again from the `package.json` in the archive, and the logs.",
            `Bring it back into an empty home: HAUMEA_HOME=<directory> haumea restore ${file}`,
        ].join("\n")
    );
};

const readManifest = (stage: string, file: string) => {
    try {
        return Schema.decodeUnknownSync(Schema.fromJsonString(Manifest))(
            readFileSync(join(stage, MANIFEST), "utf8")
        );
    } catch {
        throw new Problem(
            `${file} is not an archive of \`haumea backup\`: it has no ${MANIFEST}.`
        );
    }
};

const restore = (context: Context, words: ReadonlyArray<string>): void => {
    const { options, rest } = parse(words);
    const named = rest[0];

    if (named === undefined || rest.length > 1)
        throw usageProblem(
            ["restore", ...rest],
            named === undefined ? "Say which archive to restore." : undefined
        );

    const file = resolve(context.cwd, named);

    if (!existsSync(file)) throw new Problem(`No file ${file}.`);

    const { config, directory } = paths(context);
    const before = existsSync(config) ? statePathOf(context) : undefined;
    const serving = before === undefined ? undefined : lockHolder(before);

    // Never under a haumea that serves: it holds the state in memory too, and would write over the restored one.
    if (serving !== undefined)
        throw new Problem(
            `haumea serves this home now (process ${serving}, lock ${lockFile(before ?? "")}). Stop it first, then restore: a restore replaces the state it works on. \`--force\` does not change this.`
        );

    const present = existsSync(directory)
        ? readdirSync(directory).filter((name) => name !== SECRETS_FILE)
        : [];

    if (present.length > 0 && !options.has("force"))
        throw new Problem(
            `The home ${directory} is not empty (${present.slice(0, 6).join(", ")}${present.length > 6 ? ", ..." : ""}). A restore replaces its config, its plugins and its state. Restore into an empty home (HAUMEA_HOME=<directory>), or give \`--force\` to replace what is here. Back this one up first: haumea backup`
        );

    mkdirSync(directory, { recursive: true, mode: OWNER_DIRECTORY });
    // A directory that was there, such as one a person made for the restore, gets the mode `haumea init` gives.
    chmodSync(directory, OWNER_DIRECTORY);

    const manifest = staged(join(directory, "x"), (stage) => {
        tar(["-xzf", file, "-C", stage]);
        const read = readManifest(stage, file);

        // The old state goes whole, with the files SQLite keeps next to it, so that nothing of it is mixed in.
        if (before !== undefined)
            for (const suffix of ["", "-wal", "-shm"])
                rmSync(`${before}${suffix}`, { force: true });

        for (const name of readdirSync(stage))
            if (name !== MANIFEST && name !== "state")
                cpSync(join(stage, name), join(directory, name), {
                    recursive: true,
                    force: true,
                });

        // The state goes where the restored config says, which is the default place when it names none.
        if (read.state) {
            const state = statePathOf(context);

            mkdirSync(dirname(state), {
                recursive: true,
                mode: OWNER_DIRECTORY,
            });
            cpSync(join(stage, STATE), state, { force: true });
            // The state holds the text of every message: the owner alone reads it.
            chmodSync(state, OWNER_FILE);

            if (dirname(state) !== directory)
                chmodSync(dirname(state), OWNER_DIRECTORY);
        }

        if (existsSync(join(stage, "state", PLUGIN_DATA)))
            cpSync(
                join(stage, "state", PLUGIN_DATA),
                join(dirname(statePathOf(context)), PLUGIN_DATA),
                { recursive: true, force: true }
            );

        return read;
    });

    const stored = storedSecrets(directory);

    const unset = manifest.secrets.filter(
        (name) => (context.env[name] ?? stored.get(name) ?? "").trim() === ""
    );

    const packages = Object.keys(
        Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(
            readSetup(join(directory, "package.json"))?.["dependencies"] ?? {}
        )
    );

    context.say(
        [
            `Restored ${directory} from ${file} (made ${manifest.made} by haumea ${manifest.haumea}): the config, the plugins and ${manifest.state ? "the state" : "no state, since the archive has none"}.`,
            ...(unset.length === 0
                ? []
                : [
                      "The archive has no secret. Store each again:",
                      ...unset.map((name) => `  haumea secret set ${name}`),
                  ]),
            ...(packages.length === 0
                ? []
                : [
                      `Install the plugin packages again (${packages.join(", ")}): npm install --prefix ${directory}`,
                  ]),
            "Then check it, and start it: haumea doctor, haumea serve",
        ].join("\n")
    );
};

/** Write an archive of this home. */
export const backupCommand = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => backup(context, words);

/** Bring an archive back into this home. */
export const restoreCommand = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => restore(context, words);
