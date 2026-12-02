// `haumea backup` and `haumea restore`: one archive of a home's config, plugins and state without its secrets,
// written while haumea may serve, and brought back only into a home that nothing serves.
import { execFileSync } from "node:child_process";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { home, started } from "./home.ts";

/** A home that has served once: a state with a Policy revision, a plugin file and a secret. */
const served = async () => {
    const at = await started();

    mkdirSync(join(at.directory, "plugins"), { recursive: true });
    writeFileSync(
        join(at.directory, "plugins", "pager.mjs"),
        'export default (haumea) => haumea.plugin({ name: "pager" });\n'
    );
    mkdirSync(join(at.directory, "state", "plugins", "pager"), {
        recursive: true,
    });
    writeFileSync(
        join(at.directory, "state", "plugins", "pager", "seen.json"),
        "[1]"
    );

    const state = new DatabaseSync(join(at.directory, "state", "haumea.db"));

    state.exec("PRAGMA journal_mode = WAL");
    state.exec("CREATE TABLE marks (text TEXT)");
    state.prepare("INSERT INTO marks VALUES (?)").run("before the backup");

    return {
        ...at,
        state,
        archive: join(
            at.directory,
            "..",
            `backup-${Date.now()}-${Math.random()}.tar.gz`
        ),
    };
};

const marks = (file: string): ReadonlyArray<unknown> => {
    const database = new DatabaseSync(file, { readOnly: true });

    try {
        return database.prepare("SELECT text FROM marks").all();
    } finally {
        database.close();
    }
};

afterEach(() => {
    vi.unstubAllEnvs();
});

/** The files and folders next to a home that a backup or a restore left behind. */
const staging = (directory: string): ReadonlyArray<string> =>
    readdirSync(directory).filter((name) => name.startsWith(".haumea-backup-"));

describe("haumea backup", () => {
    it("writes one archive with the config, the plugins and a whole copy of the state, while the state is open", async () => {
        const at = await served();

        // The state is open, as under a haumea that serves, and holds a row that is only in its write-ahead log.
        expect(await at.run("backup", at.archive)).toBe(0);
        at.state.close();

        const names = execFileSync("tar", ["-tzf", at.archive], {
            encoding: "utf8",
        });

        expect(names).toContain("haumea.json");
        expect(names).toContain("plugins/pager.mjs");
        expect(names).toContain("state/haumea.db");
        expect(names).toContain("haumea-backup.json");
        // No file that SQLite keeps next to a live database, and no lock.
        expect(names).not.toMatch(/-wal|-shm|\.lock/);
    });

    it("leaves the secrets file out, and says so, with the names and how to keep them", async () => {
        const at = await served();

        expect(await at.run("backup", at.archive)).toBe(0);
        at.state.close();
        expect(
            execFileSync("tar", ["-tzf", at.archive], { encoding: "utf8" })
        ).not.toContain(".env");
        expect(at.said()).toContain(
            `Not in it: the secrets file ${join(at.directory, ".env")} (LITELLM_API_KEY). Keep the secrets where your team keeps secrets; after a restore, store each again with \`haumea secret set NAME\`.`
        );
        expect(at.said()).toContain(`haumea restore ${at.archive}`);
    });

    it("does not write over a file that is there, and needs a config", async () => {
        const at = await served();

        at.state.close();
        writeFileSync(at.archive, "mine");
        expect(await at.run("backup", at.archive)).toBe(1);
        expect(at.said()).toContain("already. Name another file");
        expect(readFileSync(at.archive, "utf8")).toBe("mine");

        const empty = home();

        expect(await empty.run("backup")).toBe(1);
        expect(empty.said()).toContain("there is nothing to back up");
    });
});

describe("haumea backup, at its boundaries", () => {
    it("says that it needs `tar` when the program is not there, and leaves no archive and no staging", async () => {
        const at = await served();

        at.state.close();
        // No program is found on this path.
        vi.stubEnv("PATH", join(at.directory, "no-programs"));
        expect(await at.run("backup", at.archive)).toBe(1);
        expect(at.said()).toContain(
            "The program `tar` failed, and haumea needs it for an archive: "
        );
        expect(existsSync(at.archive)).toBe(false);
        expect(staging(join(at.directory, ".."))).toEqual([]);
    });

    it("names the archive by the time when no file is named, and says of a home that never served that it has no state", async () => {
        const at = home();

        await at.run("init");
        at.clear();
        expect(await at.run("backup")).toBe(0);

        const [archive = ""] = readdirSync(at.directory).filter((name) =>
            /^haumea-backup-\d{4}-\d{2}-\d{2}-\d{6}\.tar\.gz$/.test(name)
        );

        expect(at.said()).toContain(`Wrote ${join(at.directory, archive)} (`);
        expect(at.said()).toMatch(
            /\(\d+ KB\): the config, the plugins with their data and no state, since this home has not served yet\.$/m
        );
        expect(at.said()).not.toContain("haumea serves this home");
        // The staging of the run is gone, and is not in the archive.
        expect(staging(at.directory)).toEqual([]);

        const fresh = home();

        expect(await fresh.run("restore", join(at.directory, archive))).toBe(0);
        expect(fresh.said()).toContain(
            "the config, the plugins and no state, since the archive has none."
        );
        expect(existsSync(join(fresh.directory, "state"))).toBe(false);
        // An archive in the home is not put into the next archive.
        at.clear();
        expect(await at.run("backup", "second.tar.gz")).toBe(0);
        expect(
            execFileSync("tar", ["-tzf", join(at.directory, "second.tar.gz")], {
                encoding: "utf8",
            })
        ).not.toContain("second.tar.gz");
    });

    it("says that the state is whole when haumea serves the home at that moment", async () => {
        const at = await served();

        writeFileSync(
            join(at.directory, "state", "haumea.db.lock"),
            `${process.ppid}\n`
        );
        expect(await at.run("backup", at.archive)).toBe(0);
        at.state.close();
        expect(at.said()).toContain(
            `haumea serves this home (process ${process.ppid}): the state in the archive is whole, as it was at this moment.`
        );
    });

    it("names no secret when the config uses none", async () => {
        const at = await served();

        at.state.close();
        at.edit((config) => ({
            ...config,
            models: { ...Object(config["models"]), apiKey: "plain" },
        }));
        expect(await at.run("backup", at.archive)).toBe(0);
        expect(at.said()).toContain(
            `Not in it: the secrets file ${join(at.directory, ".env")}. Keep the secrets`
        );

        const fresh = home();

        expect(await fresh.run("restore", at.archive)).toBe(0);
        expect(fresh.said()).not.toContain("haumea secret set");
    });

    it("keeps a state that `state.path` puts elsewhere in the home: it is copied whole, and restored to that place", async () => {
        const at = await started();
        const archive = join(at.directory, "..", `moved-${Date.now()}.tar.gz`);

        at.edit((config) => ({ ...config, state: { path: "data/haumea.db" } }));
        mkdirSync(join(at.directory, "data"));

        const state = new DatabaseSync(join(at.directory, "data", "haumea.db"));

        state.exec("PRAGMA journal_mode = WAL");
        state.exec("CREATE TABLE marks (text TEXT)");
        state.prepare("INSERT INTO marks VALUES (?)").run("in the log");
        expect(await at.run("backup", archive)).toBe(0);
        state.close();

        const names = execFileSync("tar", ["-tzf", archive], {
            encoding: "utf8",
        });

        expect(names).toContain("state/haumea.db");
        expect(names).not.toContain("data/haumea.db");

        const fresh = home();

        expect(await fresh.run("restore", archive)).toBe(0);
        expect(marks(join(fresh.directory, "data", "haumea.db"))).toEqual([
            { text: "in the log" },
        ]);
    });

    it.each(["backup", "restore"])(
        "shows how `haumea %s` is written when it gets more than one file",
        async (name) => {
            const at = await started();

            expect(await at.run(name, "a.tar.gz", "b.tar.gz")).toBe(1);
            expect(at.said()).toContain(
                `\`b.tar.gz\` is one word too many: haumea ${name}`
            );
            expect(existsSync(join(at.directory, "a.tar.gz"))).toBe(false);
        }
    );
});

describe("haumea restore, at its boundaries", () => {
    it("says that there is no such file", async () => {
        const at = home();

        expect(await at.run("restore", "gone.tar.gz")).toBe(1);
        expect(at.said()).toBe(`No file ${join(at.directory, "gone.tar.gz")}.`);
    });

    it("names the first six things of a home that is not empty, and does not count the secrets file", async () => {
        const at = await served();

        await at.run("backup", at.archive);
        at.state.close();

        const full = home();

        for (const name of ["a", "b", "c", "d", "e", "f", "g"])
            writeFileSync(join(full.directory, name), "");

        expect(await full.run("restore", at.archive)).toBe(1);
        expect(full.said()).toContain(
            `The home ${full.directory} is not empty (a, b, c, d, e, f, ...).`
        );

        // A home with only its secrets is empty: they are kept, and none is named as missing.
        const secrets = home();

        writeFileSync(join(secrets.directory, ".env"), "LITELLM_API_KEY=k\n");
        expect(await secrets.run("restore", at.archive)).toBe(0);
        expect(secrets.said()).not.toContain("haumea secret set");
        expect(readFileSync(join(secrets.directory, ".env"), "utf8")).toBe(
            "LITELLM_API_KEY=k\n"
        );
    });

    it("says to install the plugin packages again, which are not in the archive", async () => {
        const at = await served();

        writeFileSync(
            join(at.directory, "package.json"),
            JSON.stringify({ dependencies: { "haumea-plugin-rota": "^1.0.0" } })
        );
        mkdirSync(join(at.directory, "node_modules", "haumea-plugin-rota"), {
            recursive: true,
        });
        await at.run("backup", at.archive);
        at.state.close();

        const fresh = home();

        expect(await fresh.run("restore", at.archive)).toBe(0);
        expect(existsSync(join(fresh.directory, "node_modules"))).toBe(false);
        expect(fresh.said()).toContain(
            `Install the plugin packages again (haumea-plugin-rota): npm install --prefix ${fresh.directory}`
        );
    });

    it("says that it needs `tar` when the program is not there, and changes nothing in the home", async () => {
        const at = await served();

        await at.run("backup", at.archive);
        at.state.close();

        const fresh = home();

        vi.stubEnv("PATH", join(at.directory, "no-programs"));
        expect(await fresh.run("restore", at.archive)).toBe(1);
        expect(fresh.said()).toContain("The program `tar` failed");
        expect(readdirSync(fresh.directory)).toEqual([]);
    });
});

describe("haumea restore", () => {
    it("brings the config, the plugins and the state back into an empty home, and names the secrets to store again", async () => {
        const at = await served();

        await at.run("backup", at.archive);
        at.state.close();

        const fresh = home();

        expect(await fresh.run("restore", at.archive)).toBe(0);
        expect(readFileSync(fresh.file, "utf8")).toBe(
            readFileSync(at.file, "utf8")
        );
        expect(existsSync(join(fresh.directory, "plugins", "pager.mjs"))).toBe(
            true
        );
        expect(marks(join(fresh.directory, "state", "haumea.db"))).toEqual([
            { text: "before the backup" },
        ]);
        // What a plugin keeps next to the state comes back too.
        expect(
            readFileSync(
                join(fresh.directory, "state", "plugins", "pager", "seen.json"),
                "utf8"
            )
        ).toBe("[1]");
        expect(existsSync(join(fresh.directory, ".env"))).toBe(false);
        expect(fresh.said()).toContain(
            "The archive has no secret. Store each again:\n  haumea secret set LITELLM_API_KEY"
        );
        expect(fresh.said()).toContain("haumea doctor, haumea serve");
        // Nothing of the staging is left in the home.
        expect(
            readdirSync(fresh.directory).filter((name) =>
                name.startsWith(".haumea-backup-")
            )
        ).toEqual([]);
    });

    it("refuses a home that is not empty, and replaces it with --force", async () => {
        const at = await served();

        await at.run("backup", at.archive);
        at.state.prepare("INSERT INTO marks VALUES (?)").run("after it");
        at.state.close();
        at.clear();

        expect(await at.run("restore", at.archive)).toBe(1);
        expect(at.said()).toContain(`The home ${at.directory} is not empty`);
        expect(at.said()).toContain("give `--force` to replace what is here");
        expect(marks(join(at.directory, "state", "haumea.db"))).toHaveLength(2);

        expect(await at.run("restore", at.archive, "--force")).toBe(0);
        expect(marks(join(at.directory, "state", "haumea.db"))).toEqual([
            { text: "before the backup" },
        ]);
        // The secrets of the home are kept: none is named as missing.
        expect(at.said()).not.toContain("haumea secret set LITELLM_API_KEY");
    });

    it("refuses under a haumea that serves the home, also with --force", async () => {
        const at = await served();

        await at.run("backup", at.archive);
        at.state.close();
        // The lock of a haumea that runs: the process of the test's parent.
        writeFileSync(
            join(at.directory, "state", "haumea.db.lock"),
            `${process.ppid}\n`
        );
        at.clear();
        expect(await at.run("restore", at.archive, "--force")).toBe(1);
        expect(at.said()).toContain(
            `haumea serves this home now (process ${process.ppid}`
        );
        expect(at.said()).toContain("Stop it first, then restore");
    });

    it("refuses a file that is no archive of haumea, and says which archive when none is named", async () => {
        const at = home();
        const other = join(at.directory, "..", `other-${Date.now()}.tar.gz`);
        const folder = join(at.directory, "..", `other-${Date.now()}`);

        mkdirSync(folder);
        writeFileSync(join(folder, "a.txt"), "a");
        execFileSync("tar", ["-czf", other, "-C", folder, "."]);
        expect(await at.run("restore", other)).toBe(1);
        expect(at.said()).toContain("is not an archive of `haumea backup`");
        at.clear();
        expect(await at.run("restore")).toBe(1);
        expect(at.said().split("\n")[0]).toBe("Say which archive to restore.");
    });
});

describe("who may read a backup and a restored home", () => {
    const mode = (path: string): number => statSync(path).mode & 0o777;

    it("writes the archive for the owner alone, and restores the home and the state with the modes of `haumea init`", async () => {
        const at = await served();

        await at.run("backup", at.archive);
        at.state.close();
        expect(mode(at.archive)).toBe(0o600);

        // A directory a person made for the restore, open to every user of the machine.
        const fresh = home();

        chmodSync(fresh.directory, 0o755);
        expect(await fresh.run("restore", at.archive)).toBe(0);
        expect(mode(fresh.directory)).toBe(mode(at.directory));
        expect(mode(fresh.directory)).toBe(0o700);
        expect(mode(fresh.file)).toBe(0o600);
        expect(mode(join(fresh.directory, "state"))).toBe(0o700);
        expect(mode(join(fresh.directory, "state", "haumea.db"))).toBe(0o600);
    });

    it("says in plain words that the directory of the archive is not there, or cannot be written", async () => {
        const at = await started();
        const missing = join(at.directory, "no", "such", "x.tgz");

        expect(await at.run("backup", missing)).toBe(1);
        expect(at.said()).toBe(
            `No directory ${join(at.directory, "no", "such")}. Make it first (mkdir -p ${join(at.directory, "no", "such")}), or name a file in a directory that is there.`
        );
        expect(existsSync(join(at.directory, "no"))).toBe(false);

        const closed = join(at.directory, "closed");

        mkdirSync(closed, { mode: 0o500 });
        at.clear();
        expect(await at.run("backup", join(closed, "x.tgz"))).toBe(1);
        expect(at.said()).toContain(`This user may not write in ${closed}.`);
    });
});
