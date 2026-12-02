// A plugin author's test lives in the home, outside any checkout, with no `node_modules`: `haumea plugin new`
// writes it and `haumea plugin test` runs it with Node's own runner against the haumea that is installed.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import type { Context } from "../../src/cli/context.ts";
import { command } from "../../src/cli/main.ts";
import { pluginTestFiles, testCommand } from "../../src/cli/plugin/test.ts";
import { buildCommand, runBuilt } from "../support/built-command.ts";
import { haumea } from "../support/haumea-process.ts";

const home = async () => {
    // `os.tmpdir()` is outside the repository: no `node_modules` is above the plugin files.
    const dir = fs.realpathSync(
        fs.mkdtempSync(join(tmpdir(), "haumea-plugin-test-"))
    );

    const config = join(dir, "haumea.json");
    const said: Array<string> = [];

    const context: Context = {
        env: { HAUMEA_HOME: dir, HAUMEA_CONFIG: config },
        cwd: dir,
        say: (text) => void said.push(text),
        readSecret: async () => "",
    };

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    expect(await command(context, ["init"])).toBe(0);

    return {
        dir,
        config,
        said,
        cli: (...words: ReadonlyArray<string>) => command(context, words),
    };
};

it("writes a test next to the starter and runs it green with nothing installed, and red after a wrong assertion", async () => {
    const at = await home();

    expect(
        await at.cli("plugin", "new", "demo", "--tool", "--hook", "--command")
    ).toBe(0);
    expect(at.said.at(-1)).toContain("haumea plugin test demo");

    const test = join(at.dir, "plugins", "demo.test.mjs");
    const text = fs.readFileSync(test, "utf8");

    expect(text).toContain('from "@haumea/core/testing"');
    expect(text).toContain("effectTest(");
    expect(fs.existsSync(join(at.dir, "node_modules"))).toBe(false);

    const green = haumea(at.config, ["plugin", "test"]);

    expect(green.output).toContain("✔ the echo tool repeats its text");
    expect(green.output).toContain(
        "✔ the hook refuses a tool whose name ends in _delete"
    );
    expect(green.output).toContain("✔ the command prints its words");
    expect(green.output).toMatch(/pass 4\n.*fail 0/);
    expect(green.status).toBe(0);

    fs.writeFileSync(
        test,
        text.replace(
            'assert.equal(output.text, "hello");',
            'assert.equal(output.text, "goodbye");'
        )
    );

    const red = haumea(at.config, ["plugin", "test"]);

    expect(red.output).toContain("✖ the echo tool repeats its text");
    expect(red.output).toMatch(/pass 3\n.*fail 1/);
    expect(red.output).toContain(
        "A test failed, or the tests could not run (node ended with code 1)."
    );
    expect(red.status).not.toBe(0);
}, 120_000);

it("runs a TypeScript starter's test, one plugin's tests by name, and passes options to Node's runner", async () => {
    const at = await home();

    expect(await at.cli("plugin", "new", "pager", "--ts")).toBe(0);
    expect(await at.cli("plugin", "new", "demo", "--tool")).toBe(0);

    const one = haumea(at.config, ["plugin", "test", "pager"]);

    expect(one.output).toContain(
        "✔ the Source admits an event only with its secret"
    );
    expect(one.output).toMatch(/tests 3\n/);
    expect(one.status).toBe(0);

    const named = haumea(at.config, [
        "plugin",
        "test",
        "--",
        "--test-name-pattern=Policy",
    ]);

    // One test of each of the two plugins has this name.
    expect(named.output).toMatch(/tests 2\n/);
    expect(named.status).toBe(0);

    // `--trace` prints, after each test, the spans of the parts that ran in it.
    const traced = haumea(at.config, ["plugin", "test", "demo", "--trace"]);

    expect(traced.output).toMatch(
        /span plugin\.demo\.tool\.plugin_demo_echo \(\d+\.\d ms, ok\)/
    );
    expect(traced.status).toBe(0);
    expect(one.output).not.toContain("span plugin.");
}, 120_000);

it("never loads a test file as a plugin, and does not replace a test that is there", async () => {
    const at = await home();

    expect(await at.cli("plugin", "new", "demo", "--tool")).toBe(0);
    expect(await at.cli("plugin", "list")).toBe(0);

    const listed = at.said.slice(at.said.indexOf("plugin API 1")).join("\n");

    expect(listed).toContain("demo: tools plugin_demo_echo");
    expect(listed).not.toContain("demo.test");
    expect(await at.cli("plugin", "check")).toBe(0);

    fs.writeFileSync(join(at.dir, "plugins", "rota.test.mjs"), "// mine\n");
    expect(await at.cli("plugin", "new", "rota", "--tool")).toBe(1);
    expect(at.said.at(-1)).toContain("rota.test.mjs already exists");
    expect(fs.existsSync(join(at.dir, "plugins", "rota.mjs"))).toBe(false);
    expect(
        fs.readFileSync(join(at.dir, "plugins", "rota.test.mjs"), "utf8")
    ).toBe("// mine\n");
});

it("says where a test goes when there is none, and which tests exist when the name matches none", async () => {
    const at = await home();

    expect(await at.cli("plugin", "test")).toBe(1);
    expect(at.said.at(-1)).toContain(
        "A test is a file next to its plugin, named <plugin>.test.mjs. `haumea plugin new <name>` writes one"
    );

    expect(await at.cli("plugin", "new", "demo", "--tool")).toBe(0);
    expect(await at.cli("plugin", "test", "rota")).toBe(1);
    expect(at.said.at(-1)).toContain(
        "No test file rota.test.mjs, .test.js or .test.ts"
    );
    expect(at.said.at(-1)).toContain("The tests there: demo.test.mjs.");
    expect(await at.cli("plugin", "test", "a", "b")).toBe(1);
    expect(at.said.at(-1)).toContain(
        "Usage: haumea plugin test [name] [--trace] [-- <node test options>]"
    );
});

it("finds the test files of plugins/ by their ending, and keeps a reporter the person names", () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-plugin-test-files-"));
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    for (const name of ["b.test.ts", "a.test.mjs", "a.mjs", "c.test.js"])
        fs.writeFileSync(join(dir, name), "");

    expect(pluginTestFiles(dir)).toEqual(
        ["a.test.mjs", "b.test.ts", "c.test.js"].map((name) => join(dir, name))
    );
    expect(pluginTestFiles(dir, "b")).toEqual([join(dir, "b.test.ts")]);
    expect(pluginTestFiles(join(dir, "missing"))).toEqual([]);

    expect(testCommand(["a.test.mjs"], [])).toContain("--test-reporter=spec");
    expect(
        testCommand(["a.test.mjs"], ["--test-reporter=tap"]).filter((word) =>
            word.startsWith("--test-reporter")
        )
    ).toEqual(["--test-reporter=tap"]);
});

it("ends with the code Node's runner ended with, so a script tells a bad option from a failed test", async () => {
    const at = await home();

    expect(await at.cli("plugin", "new", "demo", "--tool")).toBe(0);

    const bad = haumea(at.config, [
        "plugin",
        "test",
        "--",
        "--no-such-node-option",
    ]);

    expect(bad.output).toContain("node ended with code 9");
    expect(bad.status).toBe(9);
}, 120_000);

it("writes a starter with a service in a Layer whose test runs green with nothing installed, and whose types check with the generated editor config", async () => {
    const at = await home();

    expect(await at.cli("plugin", "new", "greet", "--service")).toBe(0);
    expect(at.said.at(-1)).toContain("haumea plugin test greet");

    const file = join(at.dir, "plugins", "greet.ts");
    const test = join(at.dir, "plugins", "greet.test.ts");
    const text = fs.readFileSync(file, "utf8");

    // What a plugin with a client needs: a typed failure, a service in a Layer, a test with a fake Layer.
    expect(text).toContain('Data.TaggedError("NobodyNamed")');
    expect(text).toContain("haumea.plugin({");
    expect(text).toContain("layer: GreeterLive,");
    expect(fs.readFileSync(test, "utf8")).toContain(
        "yield* startPlugin(loaded, {\n            layer: Layer.succeed(Greeter, {"
    );
    expect(fs.existsSync(join(at.dir, "node_modules"))).toBe(false);

    const green = haumea(at.config, ["plugin", "test", "greet"]);

    expect(green.output).toContain(
        "✔ the tool greets through the plugin's own Layer"
    );
    expect(green.output).toContain(
        "✔ a fake Layer takes the place of the service, and the real one is never built"
    );
    expect(green.output).toContain(
        "✔ the declared failure is the tool's own error, and a failed call for the agent"
    );
    expect(green.output).toMatch(/pass 3\n.*fail 0/);
    expect(green.status).toBe(0);

    // The loader takes it, and the listing names its tool.
    expect(await at.cli("plugin", "check")).toBe(0);
    expect(at.said.join("\n")).toContain("plugin_greet_greet");

    // The editor's config that `plugin new` wrote checks the plugin and its test, `effect` included.
    const compiler = fileURLToPath(
        new URL("bin/tsc", import.meta.resolve("typescript/package.json"))
    );

    const check = () =>
        spawnSync(
            process.execPath,
            [
                compiler,
                "-p",
                join(at.dir, "jsconfig.json"),
                "--pretty",
                "false",
            ],
            { encoding: "utf8" }
        );

    expect(check().stdout).toBe("");
    expect(check().status).toBe(0);

    // The types are real: a tag the tool cannot fail with does not compile.
    fs.writeFileSync(
        file,
        text.replace("readOnly: true,", 'changedNothing: ["NobodyHome"],')
    );
    expect(check().status).not.toBe(0);
    expect(check().stdout).toContain(
        "A tag in changedNothing is not the tag of a failure of this tool."
    );
}, 180_000);

it("takes no part flags with --service, says what that starter is, and says that --effect is gone", async () => {
    const at = await home();

    expect(await at.cli("plugin", "new", "greet", "--service", "--tool")).toBe(
        1
    );
    expect(at.said.at(-1)).toContain(
        "`--service` writes one starter: a tool with a typed failure, a Layer with one service, and a test with a fake Layer."
    );
    expect(fs.existsSync(join(at.dir, "plugins", "greet.ts"))).toBe(false);

    // The flag of the day before the plain form was removed: every starter is written with Effect now.
    expect(await at.cli("plugin", "new", "greet", "--effect")).toBe(1);
    expect(at.said.at(-1)).toContain(
        "`--effect` is gone: every starter is written with Effect now"
    );
    expect(fs.existsSync(join(at.dir, "plugins", "greet.ts"))).toBe(false);

    expect(await at.cli("help", "plugin", "new")).toBe(0);
    expect(at.said.at(-1)).toContain("haumea plugin new <name> --service");
});

it("the test of each starter passes as it is written, with the command as it is built", () => {
    // The built command, and homes, in folders outside the repository: no `node_modules` is above the plugins.
    const built = buildCommand();

    onTestFinished(() =>
        fs.rmSync(built.dir, { recursive: true, force: true })
    );

    const starters: ReadonlyArray<ReadonlyArray<string>> = [
        [],
        ["--ts"],
        ["--ts", "--tool"],
        ["--ts", "--hook"],
        ["--ts", "--command"],
        ["--ts", "--source"],
        ["--ts", "--tool", "--hook", "--command"],
        ["--service"],
    ];

    for (const flags of starters) {
        const dir = fs.realpathSync(
            fs.mkdtempSync(join(tmpdir(), "haumea-starter-"))
        );

        onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

        const run = (...words: ReadonlyArray<string>) =>
            runBuilt(built.bin, dir, words);

        expect(run("init").status).toBe(0);

        const made = run("plugin", "new", "starter", ...flags);

        expect(made.status, made.output).toBe(0);

        const tested = run("plugin", "test", "starter");

        expect(tested.output, flags.join(" ")).toMatch(/fail 0/);
        expect(tested.output).not.toContain("ERR_MODULE_NOT_FOUND");
        expect(tested.status, tested.output).toBe(0);
    }
}, 300_000);
