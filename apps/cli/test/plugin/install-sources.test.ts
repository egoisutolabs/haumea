// A plugin package is tried from a local folder before it is published, and installed from git: `plugin add`
// records where it came from, `plugin check` compares the installed files with that record, and `plugin update`
// installs from the same place again. npm is replaced by a runner that writes the files npm would write.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { command } from "../../src/cli/main.ts";
import { installSpec, npmGitSpec } from "../../src/cli/plugin/sources.ts";
import { fieldsAt, readSetup, writeSetup } from "../../src/cli/setup-file.ts";
import { thisComputer } from "../../src/cli/system.ts";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

const home = () => {
    const root = fs.realpathSync(
        fs.mkdtempSync(join(tmpdir(), "haumea-install-sources-"))
    );

    const dir = join(root, "home");
    const folder = join(root, "work", "rota");
    const config = join(dir, "haumea.json");
    const said: Array<string> = [];

    fs.mkdirSync(dir);
    fs.mkdirSync(join(folder, "dist"), { recursive: true });
    writeSetup(join(folder, "package.json"), {
        name: "haumea-plugin-rota",
        version: "0.1.0",
        exports: "./dist/index.mjs",
    });

    const build = (text: string) =>
        fs.writeFileSync(
            join(folder, "dist", "index.mjs"),
            `export default h => h.plugin({ name: "rota", notes: ${JSON.stringify(text)} });`
        );

    build("first");
    writeSetup(config, {
        models: {
            url: "http://localhost",
            apiKey: "k",
            worker: "w",
            assessor: "a",
        },
        sources: {},
        policy: { mode: "off", rules: [], sources: {}, tools: [] },
    });

    /** What npm does for `install <folder> --install-links` and for a git address: copy the package in. */
    const run = vi.fn(async (_file: string, args: ReadonlyArray<string>) => {
        if (args[0] === "uninstall") return { code: 0, text: "" };

        const spec = args.at(-1) ?? "";
        const prefix = args[args.indexOf("--prefix") + 1] ?? dir;
        const target = join(prefix, "node_modules", "haumea-plugin-rota");
        const manifest = readSetup(join(prefix, "package.json")) ?? {};

        fs.rmSync(target, { recursive: true, force: true });
        fs.cpSync(folder, target, { recursive: true });
        writeSetup(join(prefix, "package.json"), {
            ...manifest,
            dependencies: {
                ...fieldsAt(manifest, "dependencies"),
                "haumea-plugin-rota": spec.startsWith("git+")
                    ? spec
                    : `file:${spec}`,
            },
        });

        if (spec.startsWith("git+"))
            writeSetup(join(prefix, "package-lock.json"), {
                packages: {
                    "node_modules/haumea-plugin-rota": {
                        resolved: `${spec.split("#")[0] ?? ""}#${COMMIT}`,
                    },
                },
            });

        return { code: 0, text: "" };
    });

    const context = {
        cwd: join(root, "work"),
        env: { HAUMEA_CONFIG: config },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
        system: { ...thisComputer(), run },
    };

    onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));

    return {
        dir,
        folder,
        config,
        said,
        run,
        build,
        cli: (...words: Array<string>) => command(context, words),
    };
};

it("installs a package from a local folder as a copy, records the folder, and loads it", async () => {
    const at = home();

    expect(await at.cli("plugin", "add", "./rota"), at.said.join("\n")).toBe(0);

    // npm copies the files (`--install-links`), so the home runs what was there at the install.
    expect(at.run.mock.calls[0]?.[1]).toEqual([
        "install",
        "--legacy-peer-deps",
        "--save-exact",
        "--install-links",
        "--prefix",
        at.dir,
        at.folder,
    ]);
    expect(readSetup(at.config)?.["plugins"]).toEqual(["haumea-plugin-rota"]);
    expect(readSetup(join(at.dir, "plugin-sources.json"))).toMatchObject({
        "haumea-plugin-rota": { kind: "local", path: at.folder },
    });
    expect(at.said.join("\n")).toContain(
        `Added the plugin haumea-plugin-rota@0.1.0 from the folder ${at.folder}.`
    );
    expect(at.said.join("\n")).toContain(
        "install it again with `haumea plugin update haumea-plugin-rota`"
    );

    at.said.length = 0;
    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
    expect(at.said.join("\n")).toContain(
        `ok haumea-plugin-rota: installed 0.1.0 from the folder ${at.folder}; its files are as recorded at the install (matches)`
    );
}, 60_000);

it("says in `plugin check` when the installed files differ from recorded, and `plugin update` installs the folder again", async () => {
    const at = home();

    await at.cli("plugin", "add", "./rota");
    fs.appendFileSync(
        join(at.dir, "node_modules", "haumea-plugin-rota", "dist", "index.mjs"),
        "\n// changed in place"
    );
    at.said.length = 0;
    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toContain(
        "failed haumea-plugin-rota: installed 0.1.0 from the folder"
    );
    expect(at.said.join("\n")).toContain(
        "its files differ from recorded: something changed the installed copy (differs). Install it again from there: haumea plugin update haumea-plugin-rota"
    );

    // The author changes the folder and builds it: an update takes the new files and records them.
    at.build("second");
    at.said.length = 0;
    expect(
        await at.cli("plugin", "update", "haumea-plugin-rota"),
        at.said.join("\n")
    ).toBe(0);
    expect(at.run.mock.calls.at(-1)?.[1].slice(0, 4)).toEqual([
        "install",
        "--legacy-peer-deps",
        "--save-exact",
        "--install-links",
    ]);
    expect(at.run.mock.calls.at(-1)?.[1].at(-1)).toBe(at.folder);
    expect(at.said.join("\n")).toContain(`from the folder ${at.folder}`);
    expect(
        fs.readFileSync(
            join(
                at.dir,
                "node_modules",
                "haumea-plugin-rota",
                "dist",
                "index.mjs"
            ),
            "utf8"
        )
    ).toContain("second");
    at.said.length = 0;
    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
}, 120_000);

it("installs from git through npm and records the commit that was installed", async () => {
    const at = home();

    expect(
        await at.cli(
            "plugin",
            "add",
            "git:https://git.example/team/rota.git@v1"
        ),
        at.said.join("\n")
    ).toBe(0);
    expect(at.run.mock.calls[0]?.[1].at(-1)).toBe(
        "git+https://git.example/team/rota.git#v1"
    );
    expect(readSetup(join(at.dir, "plugin-sources.json"))).toEqual({
        "haumea-plugin-rota": {
            kind: "git",
            url: "https://git.example/team/rota.git",
            ref: "v1",
            commit: COMMIT,
        },
    });
    expect(at.said.join("\n")).toContain(
        "Added the plugin haumea-plugin-rota@0.1.0 from https://git.example/team/rota.git at commit 0123456789ab."
    );
    at.said.length = 0;
    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
    expect(at.said.join("\n")).toContain(
        "ok haumea-plugin-rota: installed 0.1.0 from https://git.example/team/rota.git; commit 0123456789ab, recorded 0123456789ab (matches)"
    );

    // An update asks the same repository and the same ref again.
    at.said.length = 0;
    expect(
        await at.cli("plugin", "update", "haumea-plugin-rota"),
        at.said.join("\n")
    ).toBe(0);
    expect(at.run.mock.calls.at(-1)?.[1].at(-1)).toBe(
        "git+https://git.example/team/rota.git#v1"
    );

    // Removing the plugin forgets where it came from.
    expect(await at.cli("plugin", "remove", "haumea-plugin-rota")).toBe(0);
    expect(readSetup(join(at.dir, "plugin-sources.json"))).toEqual({});
}, 120_000);

it("tells a folder, a git address and an npm name apart", () => {
    const at = home();
    const cwd = join(at.folder, "..");

    expect(installSpec("./rota", cwd)).toEqual({
        kind: "local",
        path: at.folder,
        name: "haumea-plugin-rota",
    });
    expect(installSpec(at.folder, "/")).toMatchObject({ kind: "local" });
    expect(installSpec("haumea-plugin-pager@2", cwd)).toEqual({
        kind: "npm",
        spec: "haumea-plugin-pager@2",
    });
    expect(installSpec("https://git.example/t/r.git", cwd)).toEqual({
        kind: "git",
        url: "https://git.example/t/r.git",
        ref: undefined,
    });
    expect(installSpec("git:git@git.example:t/r.git@main", cwd)).toEqual({
        kind: "git",
        url: "git@git.example:t/r.git",
        ref: "main",
    });
    expect(npmGitSpec("git@git.example:t/r.git", "main")).toBe(
        "git@git.example:t/r.git#main"
    );
    expect(() => installSpec("./nothing-here", cwd)).toThrow("No folder");
    fs.mkdirSync(join(cwd, "empty"));
    expect(() => installSpec("./empty", cwd)).toThrow(
        "is not a package: it has no package.json"
    );
});

it("says in `plugin check` when the commit of a git package differs from recorded or is not known, and `plugin update` records it again", async () => {
    const at = home();
    const lock = join(at.dir, "package-lock.json");
    const other = "fedcba9876543210fedcba9876543210fedcba98";

    // No ref is asked for: npm takes the repository's default branch, and the record names none.
    expect(
        await at.cli("plugin", "add", "https://git.example/team/rota.git"),
        at.said.join("\n")
    ).toBe(0);
    expect(at.run.mock.calls[0]?.[1].at(-1)).toBe(
        "git+https://git.example/team/rota.git"
    );
    expect(readSetup(join(at.dir, "plugin-sources.json"))).toEqual({
        "haumea-plugin-rota": {
            kind: "git",
            url: "https://git.example/team/rota.git",
            commit: COMMIT,
        },
    });

    // Something else installed another commit into the home.
    writeSetup(lock, {
        packages: {
            "node_modules/haumea-plugin-rota": {
                resolved: `git+https://git.example/team/rota.git#${other}`,
            },
        },
    });
    at.said.length = 0;
    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toContain(
        "failed haumea-plugin-rota: installed 0.1.0 from https://git.example/team/rota.git; commit fedcba987654, recorded 0123456789ab (differs). Install it again from there: haumea plugin update haumea-plugin-rota"
    );

    fs.rmSync(lock);
    at.said.length = 0;
    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toContain(
        "commit unknown, recorded 0123456789ab (differs)."
    );

    at.said.length = 0;
    expect(
        await at.cli("plugin", "update", "haumea-plugin-rota"),
        at.said.join("\n")
    ).toBe(0);
    expect(at.said.join("\n")).toContain(
        "Updated haumea-plugin-rota from 0.1.0 to 0.1.0 from https://git.example/team/rota.git."
    );
    at.said.length = 0;
    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
}, 120_000);

it("refuses a package that is in the home already: a folder by its name, a repository when npm adds nothing", async () => {
    const at = home();

    await at.cli("plugin", "add", "./rota");

    const calls = at.run.mock.calls.length;

    at.said.length = 0;
    expect(await at.cli("plugin", "add", "./rota")).toBe(1);
    expect(at.said.join("\n")).toBe(
        "The package haumea-plugin-rota is already in the config."
    );
    // npm was not asked again.
    expect(at.run.mock.calls).toHaveLength(calls);

    const git = home();

    await git.cli("plugin", "add", "https://git.example/team/rota.git");
    git.said.length = 0;
    expect(
        await git.cli("plugin", "add", "https://git.example/team/rota.git")
    ).toBe(1);
    expect(git.said.at(-1)).toBe(
        "npm installed nothing new from https://git.example/team/rota.git. Is this package in the home already? `haumea plugin list` shows the plugins."
    );
    expect(readSetup(git.config)?.["plugins"]).toEqual(["haumea-plugin-rota"]);
}, 120_000);

it("shows what npm said when an install fails, and leaves the config and the record as they were", async () => {
    const at = home();

    at.run.mockResolvedValueOnce({
        code: 1,
        text: "npm error 404 Not Found: haumea-plugin-pager\n",
    });
    expect(await at.cli("plugin", "add", "haumea-plugin-pager")).toBe(1);
    expect(at.said.slice(-2)).toEqual([
        "npm error 404 Not Found: haumea-plugin-pager",
        "npm install ended with 1.",
    ]);
    expect(readSetup(at.config)?.["plugins"]).toBeUndefined();

    // The folder of an installed package is gone: the update fails, and the installed copy still runs.
    await at.cli("plugin", "add", "./rota");
    at.run.mockResolvedValueOnce({
        code: 1,
        text: "npm error ENOENT: no such folder\n",
    });
    at.said.length = 0;
    expect(await at.cli("plugin", "update", "haumea-plugin-rota")).toBe(1);
    expect(at.said.join("\n")).toContain(
        "Update of haumea-plugin-rota failed: npm install ended with 1."
    );
    expect(at.said.at(-1)).toBe("Plugin update failed.");
    at.said.length = 0;
    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
    expect(at.said.join("\n")).toContain(
        "its files are as recorded at the install (matches)"
    );
}, 120_000);
