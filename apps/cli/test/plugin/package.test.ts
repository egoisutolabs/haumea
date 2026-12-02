// Compile and test the generated package against the workspace's public plugin API.
import * as fs from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished, vi } from "vitest";
import { callTool, loadPlugin, run as runEffect } from "@haumea/core/testing";
import { command } from "../../src/cli/main.ts";
import { plugin } from "../../src/cli/plugin.ts";
import { thisComputer } from "../../src/cli/system.ts";

const workspace = fileURLToPath(new URL("../../../..", import.meta.url));

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-package-"));

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: join(dir, "home", "haumea.json") },
        say: () => {},
        readSecret: async () => "",
    };

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return {
        dir,
        cli: (...words: Array<string>) => plugin(context, words, new Set()),
    };
};

const run = (cwd: string, binary: string, words: Array<string>) => {
    const result = spawnSync(process.execPath, [binary, ...words], {
        cwd,
        encoding: "utf8",
        timeout: 30000,
    });

    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);

    return result.stdout;
};

it("writes a standalone package whose types, build and generated tests pass", async () => {
    const at = home();
    await at.cli("new", "rota", "--package", "author/rota");
    const target = join(at.dir, "author", "rota");

    const manifest = JSON.parse(
        fs.readFileSync(join(target, "package.json"), "utf8")
    );

    expect(manifest).toMatchObject({
        name: "rota",
        keywords: ["haumea"],
        peerDependencies: {
            "@haumea/core": expect.any(String),
            effect: "4.1.2",
        },
    });
    expect(fs.readFileSync(join(target, "README.md"), "utf8")).toContain(
        "haumea plugin add rota"
    );
    // The starter says how to try the package before it is published, and where its peer comes from.
    const readme = fs.readFileSync(join(target, "README.md"), "utf8");

    expect(readme).toContain(
        "## Try it in your haumea before you publish\n\n```sh\nnpm run build\nhaumea plugin add .\n```"
    );
    expect(readme).toContain("## Where @haumea/core comes from");
    expect(readme).toContain("haumea plugin update rota");
    expect(fs.readFileSync(join(target, ".gitignore"), "utf8")).toBe(
        "node_modules/\ndist/\n*.tgz\n"
    );
    expect(manifest.scripts.typecheck).toBe(
        "tsc --noEmit -p tsconfig.test.json"
    );
    fs.symlinkSync(
        join(workspace, "node_modules"),
        join(target, "node_modules"),
        "dir"
    );

    const compiler = fileURLToPath(
        new URL("bin/tsc", import.meta.resolve("typescript/package.json"))
    );

    // `npm run typecheck` checks the tests too: a mistake in `test/` is found.
    run(target, compiler, [
        "--noEmit",
        "-p",
        "tsconfig.test.json",
        "--pretty",
        "false",
    ]);

    const test = join(target, "test", "index.test.ts");
    const written = fs.readFileSync(test, "utf8");

    fs.writeFileSync(test, `${written}\nconst wrong: number = "text";\n`);

    const checked = spawnSync(
        process.execPath,
        [compiler, "--noEmit", "-p", "tsconfig.test.json", "--pretty", "false"],
        { cwd: target, encoding: "utf8", timeout: 30000 }
    );

    expect(checked.status).not.toBe(0);
    expect(checked.stdout).toContain("test/index.test.ts");
    fs.writeFileSync(test, written);
    run(target, compiler, ["--pretty", "false"]);
    expect(fs.existsSync(join(target, "dist", "index.d.ts"))).toBe(true);

    const loaded = await runEffect(
        loadPlugin(join(target, "dist", "index.js"))
    );

    expect(
        await runEffect(callTool(loaded, "plugin_rota_echo", { text: "built" }))
    ).toMatchObject({ text: "built" });
    expect(loaded.sources[0]?.setup?.("ONCALL")).toMatchObject({
        settings: { secret: "env:ONCALL_SECRET" },
        policy: { allowed: [], bots: [], admission: {} },
    });
    const config = join(at.dir, "vitest.config.mts");
    fs.writeFileSync(
        config,
        `export default ${JSON.stringify({
            resolve: {
                alias: {
                    "@haumea/core/testing": join(
                        workspace,
                        "packages/core/src/testing.ts"
                    ),
                    "@haumea/core/plugin": join(
                        workspace,
                        "packages/core/src/plugin.ts"
                    ),
                },
            },
            test: { include: ["test/index.test.ts"] },
        })};`
    );

    const vitest = join(
        dirname(fileURLToPath(import.meta.resolve("vitest/package.json"))),
        "vitest.mjs"
    );

    expect(
        run(target, vitest, ["run", "--config", config, "--root", target])
    ).toContain("2 passed");
    expect(fs.existsSync(join(at.dir, "home"))).toBe(false);
}, 60000);

it("writes a package with a service in a Layer whose types check and whose tests pass", async () => {
    const at = home();

    await at.cli("new", "rota", "--service", "--package", "author/rota");

    const target = join(at.dir, "author", "rota");
    const index = fs.readFileSync(join(target, "src", "index.ts"), "utf8");

    expect(index).toContain("haumea.plugin({");
    expect(index).toContain('Data.TaggedError("NobodyNamed")');

    const readme = fs.readFileSync(join(target, "README.md"), "utf8");

    expect(readme).toContain("with a service of its own");
    expect(readme).toContain("haumea policy tool plugin_rota_greet read");
    expect(readme).not.toContain("haumea source add");

    fs.symlinkSync(
        join(workspace, "node_modules"),
        join(target, "node_modules"),
        "dir"
    );

    const compiler = fileURLToPath(
        new URL("bin/tsc", import.meta.resolve("typescript/package.json"))
    );

    run(target, compiler, [
        "--noEmit",
        "-p",
        "tsconfig.test.json",
        "--pretty",
        "false",
    ]);
    run(target, compiler, ["--pretty", "false"]);

    const loaded = await runEffect(
        loadPlugin(join(target, "dist", "index.js"))
    );

    expect(
        await runEffect(
            callTool(loaded, "plugin_rota_greet", { person: "Ana" })
        )
    ).toMatchObject({ text: "Hello, Ana.", isError: false });

    const config = join(at.dir, "vitest.config.mts");

    fs.writeFileSync(
        config,
        `export default ${JSON.stringify({
            resolve: {
                alias: {
                    "@haumea/core/testing": join(
                        workspace,
                        "packages/core/src/testing.ts"
                    ),
                    "@haumea/core/plugin": join(
                        workspace,
                        "packages/core/src/plugin.ts"
                    ),
                },
            },
            test: { include: ["test/index.test.ts"] },
        })};`
    );

    const vitest = join(
        dirname(fileURLToPath(import.meta.resolve("vitest/package.json"))),
        "vitest.mjs"
    );

    expect(
        run(target, vitest, ["run", "--config", config, "--root", target])
    ).toContain("3 passed");
}, 60000);

it("defaults to the current directory and never replaces an existing package", async () => {
    const at = home();
    await at.cli("new", "rota", "--package");
    const file = join(at.dir, "rota", "src", "index.ts");
    fs.writeFileSync(file, "// author's work\n");
    await expect(at.cli("new", "rota", "--package")).rejects.toThrow(
        "already exists"
    );
    expect(fs.readFileSync(file, "utf8")).toBe("// author's work\n");
    await expect(at.cli("new", "bad", "--package", "--tool")).rejects.toThrow(
        "Usage:"
    );
    await expect(
        at.cli("new", "bad", "--package", "dir", "extra")
    ).rejects.toThrow("Usage:");
});

/** Whether npm can be run here. The test that installs with the real npm needs it, and no network. */
const hasNpm =
    spawnSync("npm", ["--version"], { encoding: "utf8" }).status === 0;

it.skipIf(!hasNpm)(
    "a package that names @haumea/core and effect as peers installs from a folder with no registry",
    async () => {
        const root = fs.realpathSync(
            fs.mkdtempSync(join(tmpdir(), "haumea-peers-"))
        );

        onTestFinished(() => fs.rmSync(root, { recursive: true, force: true }));

        const said: Array<string> = [];

        const context = {
            cwd: root,
            env: {
                HAUMEA_HOME: join(root, "home"),
                HAUMEA_CONFIG: join(root, "home", "haumea.json"),
            },
            say: (text: string) => void said.push(text),
            readSecret: async () => "",
            system: thisComputer(),
        };

        const cli = (...words: Array<string>) => command(context, words);

        // The real npm, with no registry it may ask: offline, an empty cache, and an address where nothing answers.
        vi.stubEnv("npm_config_offline", "true");
        vi.stubEnv("npm_config_cache", join(root, "npm-cache"));
        vi.stubEnv("npm_config_registry", "http://127.0.0.1:9/");
        onTestFinished(() => void vi.unstubAllEnvs());

        expect(await cli("init")).toBe(0);
        expect(
            await cli("plugin", "new", "team-rota", "--package", "./team-rota")
        ).toBe(0);

        const target = join(root, "team-rota");

        // A folder that was not built is refused with what to do, and npm does not run.
        said.length = 0;
        expect(await cli("plugin", "add", "./team-rota")).toBe(1);
        expect(said.join("\n")).toContain(
            "names ./dist/index.js as its entry, and the folder has no such file: build it first"
        );

        // The build, as `npm run build` does it, with the workspace's compiler and types.
        fs.symlinkSync(
            join(workspace, "node_modules"),
            join(target, "node_modules"),
            "dir"
        );
        run(
            target,
            fileURLToPath(
                new URL(
                    "bin/tsc",
                    import.meta.resolve("typescript/package.json")
                )
            ),
            ["--pretty", "false"]
        );
        fs.rmSync(join(target, "node_modules"));

        said.length = 0;
        expect(await cli("plugin", "add", "./team-rota"), said.join("\n")).toBe(
            0
        );
        expect(said.join("\n")).toContain(
            "Added the plugin team-rota@0.1.0 from the folder"
        );

        // Neither peer was installed into the home: the plugin runs on the host's copies.
        const modules = join(root, "home", "node_modules");

        expect(
            fs.existsSync(join(modules, "team-rota", "dist", "index.js"))
        ).toBe(true);
        expect(fs.existsSync(join(modules, "@haumea"))).toBe(false);
        expect(fs.existsSync(join(modules, "effect"))).toBe(false);

        said.length = 0;
        expect(await cli("plugin", "check"), said.join("\n")).toBe(0);
        expect(said.join("\n")).toMatch(/ok team-rota/);
    },
    120_000
);
