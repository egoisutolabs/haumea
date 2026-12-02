// Check editor defaults and preserve the settings a person changed.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { PACKAGE_ROOT } from "@haumea/core/app/home.ts";
import { command } from "../../src/cli/main.ts";
import type { Context } from "../../src/cli/context.ts";
import { readSetup, writeSetup } from "../../src/cli/setup-file.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-plugin-types-"));

    const said: Array<string> = [];

    const context: Context = {
        env: { HAUMEA_CONFIG: join(dir, "haumea.json") },
        cwd: tmpdir(),
        say: (text) => {
            said.push(text);
        },
        readSecret: async () => "",
    };

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return {
        dir,
        said,
        cli: (...words: ReadonlyArray<string>) =>
            command(context, ["plugin", ...words]),
    };
};

it("refreshes haumea paths while preserving a person's settings and other paths", async () => {
    const at = home();
    const file = join(at.dir, "jsconfig.json");
    writeSetup(file, {
        include: ["custom/**/*"],
        exclude: ["legacy"],
        custom: { keep: true },
        compilerOptions: {
            checkJs: false,
            strict: false,
            module: "esnext",
            noEmit: false,
            paths: {
                other: ["./other.js"],
                "@haumea/core/plugin": ["old"],
                "@haumea/core/testing": ["old"],
            },
        },
    });
    expect(await at.cli("types")).toBe(0);
    const saved = readSetup(file);
    expect(saved).toMatchObject({
        include: ["custom/**/*"],
        exclude: ["legacy"],
        custom: { keep: true },
        compilerOptions: {
            checkJs: false,
            strict: false,
            module: "esnext",
            noEmit: false,
            paths: {
                other: ["./other.js"],
                "@haumea/core/plugin": [join(PACKAGE_ROOT, "src/plugin.ts")],
                "@haumea/core/testing": [join(PACKAGE_ROOT, "src/testing.ts")],
            },
        },
    });
    expect(await at.cli("new", "rota")).toBe(0);
    expect(readSetup(file)).toEqual(saved);
});

it("creates editor settings without a starter and refuses malformed existing settings", async () => {
    const at = home();
    const file = join(at.dir, "jsconfig.json");
    expect(await at.cli("types")).toBe(0);
    expect(readSetup(file)).toMatchObject({
        compilerOptions: {
            checkJs: true,
            strict: true,
            module: "nodenext",
            allowImportingTsExtensions: true,
            noEmit: true,
        },
    });
    fs.writeFileSync(file, '{"compilerOptions": false}');
    expect(await at.cli("types")).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe('{"compilerOptions": false}');
});

it.each([
    '{"compilerOptions": false}',
    '{"compilerOptions":{"paths":false}}',
    "{broken",
])(
    "does not publish a plugin when editor settings are invalid: %s",
    async (text) => {
        const at = home();
        const file = join(at.dir, "jsconfig.json");
        fs.writeFileSync(file, text);
        expect(await at.cli("new", "demo", "--tool")).toBe(1);
        expect(fs.existsSync(join(at.dir, "plugins", "demo.mjs"))).toBe(false);
        expect(fs.readFileSync(file, "utf8")).toBe(text);
        fs.writeFileSync(file, "{}");
        expect(await at.cli("new", "demo", "--tool")).toBe(0);
    }
);

it("leaves editor settings with comments intact and explains the skipped update", async () => {
    const at = home();
    const file = join(at.dir, "jsconfig.json");

    const text =
        '{ // own defaults\n"compilerOptions": { /* preserve */ "checkJs": false, }, "url": "https://example.test", }';

    fs.writeFileSync(file, text);
    expect(await at.cli("new", "demo", "--tool")).toBe(0);
    expect(fs.existsSync(join(at.dir, "plugins", "demo.mjs"))).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toBe(text);
    expect(at.said.join("\n")).toMatch(/comments.*unchanged/i);
    expect(await at.cli("types")).toBe(0);
    expect(fs.readFileSync(file, "utf8")).toBe(text);
});

it("does not publish a plugin when the editor file cannot be read", async () => {
    const at = home();
    fs.mkdirSync(join(at.dir, "jsconfig.json"));
    expect(await at.cli("new", "demo", "--tool")).toBe(1);
    expect(fs.existsSync(join(at.dir, "plugins", "demo.mjs"))).toBe(false);
});
