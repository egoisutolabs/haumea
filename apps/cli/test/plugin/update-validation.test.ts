// Reject incompatible configured parts and conflicts against the full enabled plugin set before publication.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { command } from "../../src/cli/main.ts";
import { thisComputer } from "../../src/cli/system.ts";
import { readSetup, writeSetup } from "../../src/cli/setup-file.ts";

/** The folder that an npm call of the test installed into. */
const prefixOf = (args: ReadonlyArray<string> | undefined): string =>
    args?.[args.indexOf("--prefix") + 1] ?? "";

const commandPart =
    'h.command({name:"shared",description:"shared",run:()=>{}})';

const configured = (parts: string) =>
    `export default h=>h.configure({settings: h.Settings()("rota", h.Schema.Struct({token:h.Schema.Literal("from-file")})), make:()=>h.plugin(${parts})});`;

const home = (body: string, other = false) => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-update-validation-"));
    const file = join(dir, "haumea.json");
    const target = join(dir, "node_modules", "rota");
    const said: Array<string> = [];
    fs.mkdirSync(target, { recursive: true });
    writeSetup(join(target, "package.json"), {
        name: "rota",
        version: "1.0.0",
        exports: "./index.mjs",
    });
    fs.writeFileSync(
        join(target, "index.mjs"),
        'export default h=>h.plugin({name:"rota",api:1});'
    );
    writeSetup(join(dir, "package.json"), {
        private: true,
        dependencies: { rota: "1.0.0" },
    });
    writeSetup(join(dir, "package-lock.json"), {
        lockfileVersion: 3,
        version: "old",
    });
    fs.writeFileSync(join(dir, ".env"), "TOKEN=from-file\n");
    writeSetup(file, {
        plugins: ["rota"],
        pluginSettings: { rota: { token: "env:TOKEN" } },
    });

    if (other) {
        fs.mkdirSync(join(dir, "plugins"));
        fs.writeFileSync(
            join(dir, "plugins", "other.mjs"),
            `export default h=>h.plugin({name:"other",commands:[${commandPart}]});`
        );
    }

    const before = fs.readFileSync(join(dir, "package.json"), "utf8");

    const run = vi.fn(async (_file: string, args: ReadonlyArray<string>) => {
        const stage = args[args.indexOf("--prefix") + 1] ?? "";
        expect(fs.readFileSync(join(stage, "package.json"), "utf8")).toBe(
            before
        );
        expect(readSetup(join(stage, "package-lock.json"))?.["version"]).toBe(
            "old"
        );
        fs.cpSync(join(dir, "node_modules"), join(stage, "node_modules"), {
            recursive: true,
        });
        const next = join(stage, "node_modules", "rota");
        fs.writeFileSync(join(next, "index.mjs"), body);
        writeSetup(join(next, "package.json"), {
            name: "rota",
            version: "2.0.0",
            exports: "./index.mjs",
        });
        writeSetup(join(stage, "package.json"), {
            private: true,
            dependencies: { rota: "2.0.0" },
        });
        writeSetup(join(stage, "package-lock.json"), {
            lockfileVersion: 3,
            version: "new",
        });

        return { code: 0, text: "" };
    });

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
        system: { ...thisComputer(), run },
    };

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return {
        dir,
        file,
        said,
        run,
        cli: (...words: Array<string>) => command(context, words),
    };
};

it.each([
    [configured("{api:99}"), false, "requires API 99"],
    [configured(`{commands:[${commandPart}]}`), true, 'command "shared"'],
])("rejects staged configured parts: %s", async (body, other, reason) => {
    const at = home(body, other);
    expect(await at.cli("plugin", "update"), at.said.join("\n")).toBe(1);
    expect(at.said.join("\n")).toContain(reason);
    expect(at.run).toHaveBeenCalledTimes(1);
    expect(
        readSetup(join(at.dir, "node_modules", "rota", "package.json"))?.[
            "version"
        ]
    ).toBe("1.0.0");
    expect(readSetup(join(at.dir, "package-lock.json"))?.["version"]).toBe(
        "old"
    );
    expect(
        fs
            .readdirSync(at.dir)
            .some((name) => name.startsWith(".plugin-update-"))
    ).toBe(false);
});

it("publishes compatible configured code and its lock together, preserving activation", async () => {
    const at = home(configured("{api:1}"));
    writeSetup(at.file, {
        plugins: ["rota"],
        disabledPlugins: [{ name: "rota", origin: "rota" }],
        pluginSettings: { rota: { token: "env:TOKEN" } },
    });
    const before = fs.readFileSync(at.file, "utf8");
    expect(await at.cli("plugin", "update"), at.said.join("\n")).toBe(0);
    expect(readSetup(join(at.dir, "package-lock.json"))?.["version"]).toBe(
        "new"
    );
    expect(fs.readFileSync(at.file, "utf8")).toBe(before);
    expect(at.run).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(prefixOf(at.run.mock.calls[0]?.[1]))).toBe(false);
});
