// Exercise package updates with npm replaced by a runner that writes real installed files.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { command } from "../../src/cli/main.ts";
import { thisComputer } from "../../src/cli/system.ts";
import { fieldsAt, readSetup, writeSetup } from "../../src/cli/setup-file.ts";

/** The folder that an npm call of the test installed into. */
const prefixOf = (args: ReadonlyArray<string> | undefined): string =>
    args?.[args.indexOf("--prefix") + 1] ?? "";

const home = (next = "export const api = 1;") => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-update-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];

    const install = (
        name: string,
        version: string,
        body: string,
        root = dir
    ) => {
        const target = join(root, "node_modules", name);
        fs.mkdirSync(target, { recursive: true });
        fs.writeFileSync(
            join(target, "package.json"),
            JSON.stringify({ name, version, exports: "./index.mjs" })
        );
        fs.writeFileSync(
            join(target, "index.mjs"),
            'import {api} from "./api.mjs"; export default h => h.plugin({name:"rota",api});'
        );
        fs.writeFileSync(join(target, "api.mjs"), body);
        const manifest = readSetup(join(root, "package.json")) ?? {};
        writeSetup(join(root, "package.json"), {
            ...manifest,
            dependencies: {
                ...fieldsAt(manifest, "dependencies"),
                [name]: version,
            },
        });
    };

    const run = vi.fn(async (_file: string, args: ReadonlyArray<string>) => {
        const spec = args.at(-1) ?? "";
        const split = spec.lastIndexOf("@");
        const name = spec.slice(0, split);

        const version =
            spec.slice(split + 1) === "latest"
                ? "2.0.0"
                : spec.slice(split + 1);

        install(
            name,
            version,
            version === "1.0.0" ? "export const api = 1;" : next,
            args[args.indexOf("--prefix") + 1]
        );

        return { code: 0, text: "installed" };
    });

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
        system: { ...thisComputer(), run },
    };

    writeSetup(file, { plugins: ["@team/rota"] });
    install("@team/rota", "1.0.0", "export const api = 1;");
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    const cli = (...words: Array<string>) => command(context, words);

    return { dir, file, said, run, install, cli };
};

it.each([undefined, "@team/rota", "@team/rota@3.2.1"])(
    "stages %s before replacing the live tree",
    async (spec) => {
        const at = home();
        expect(
            await at.cli(
                "plugin",
                "update",
                ...(spec === undefined ? [] : [spec])
            ),
            at.said.join("\n")
        ).toBe(0);
        const prefix = prefixOf(at.run.mock.calls[0]?.[1]);
        expect(prefix).not.toBe(at.dir);
        expect(prefix.startsWith(at.dir + "/")).toBe(true);
        expect(fs.existsSync(prefix)).toBe(false);
        expect(
            readSetup(join(at.dir, "package.json"))?.["dependencies"]
        ).toEqual({
            "@team/rota": spec?.endsWith("3.2.1") ? "3.2.1" : "2.0.0",
        });
        expect(readSetup(at.file)?.["plugins"]).toEqual(["@team/rota"]);
    }
);

it.each(["export const api = 99;", 'throw new Error("broken dependency");'])(
    "keeps the earlier tree without another npm call after rejection: %s",
    async (body) => {
        const at = home(body);
        expect(await at.cli("plugin", "list")).toBe(0);
        expect(await at.cli("plugin", "update")).toBe(1);
        expect(at.run).toHaveBeenCalledTimes(1);
        expect(
            readSetup(join(at.dir, "package.json"))?.["dependencies"]
        ).toEqual({ "@team/rota": "1.0.0" });
        expect(await at.cli("plugin", "check")).toBe(0);
        expect(fs.readdirSync(at.dir).sort()).toEqual([
            "haumea.json",
            "node_modules",
            "package.json",
        ]);
    }
);

it("keeps the earlier tree when npm changes files and then fails", async () => {
    const at = home();
    at.run.mockImplementation(async (_file, args) => {
        const prefix = args[args.indexOf("--prefix") + 1];
        at.install("@team/rota", "2.0.0", "export const api=99;", prefix);

        return { code: 7, text: "registry down" };
    });
    expect(await at.cli("plugin", "update")).toBe(1);
    expect(at.run).toHaveBeenCalledTimes(1);
    expect(readSetup(join(at.dir, "package.json"))?.["dependencies"]).toEqual({
        "@team/rota": "1.0.0",
    });
    expect(await at.cli("plugin", "check")).toBe(0);
    expect(fs.readdirSync(at.dir).sort()).toEqual([
        "haumea.json",
        "node_modules",
        "package.json",
    ]);
});
