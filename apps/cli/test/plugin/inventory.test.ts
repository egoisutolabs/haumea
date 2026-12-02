// Check package origins and the configuration contract used by plugin activation.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { Schema } from "effect";
import { HaumeaConfigSchema } from "@haumea/core/app/config/schema.ts";
import { configJsonSchema } from "@haumea/core/app/config/json-schema.ts";
import { plugin } from "../../src/cli/plugin.ts";
import { thisComputer } from "../../src/cli/system.ts";
import { readSetup, writeSetup } from "../../src/cli/setup-file.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-activation-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
        system: {
            ...thisComputer(),
            run: async () => ({ code: 0, text: "removed" }),
        },
    };

    const cli = (...words: Array<string>) => plugin(context, words, new Set());
    fs.mkdirSync(join(dir, "plugins"));
    writeSetup(file, {});
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return { dir, file, said, context, cli };
};

it("disables a named package without removing its config entry or files", async () => {
    const at = home();
    const directory = join(at.dir, "node_modules", "rota-package");
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(
        join(directory, "package.json"),
        JSON.stringify({
            name: "rota-package",
            version: "2.3.4",
            type: "module",
            exports: "./index.mjs",
        })
    );
    fs.writeFileSync(
        join(directory, "index.mjs"),
        'export default h => h.plugin({name:"rota"});'
    );
    writeSetup(at.file, { plugins: ["rota-package"] });
    await at.cli("list");
    expect(at.said.join("\n")).toContain("rota-package@2.3.4");
    await at.cli("list", "--json");
    expect(JSON.parse(at.said.at(-1) ?? "").plugins).toContainEqual(
        expect.objectContaining({
            name: "@haumea/github",
            disabled: false,
            origin: { kind: "bundled", package: "@haumea/github" },
        })
    );
    await at.cli("disable", "rota");
    expect(readSetup(at.file)).toEqual({
        plugins: ["rota-package"],
        disabledPlugins: [{ name: "rota", origin: "rota-package" }],
    });
    await at.cli("list", "--json");
    expect(JSON.parse(at.said.at(-1) ?? "").plugins).toContainEqual(
        expect.objectContaining({
            name: "rota",
            disabled: true,
            origin: expect.objectContaining({
                kind: "package",
                package: "rota-package",
                version: "2.3.4",
            }),
        })
    );
    expect(fs.existsSync(directory)).toBe(true);
    await at.cli("enable", "rota-package");
    expect(readSetup(at.file)?.["disabledPlugins"]).toEqual([]);
    await at.cli("disable", "rota");
    await at.cli("remove", "rota-package");
    expect(readSetup(at.file)).toEqual({ plugins: [], disabledPlugins: [] });
});

it("exposes disabled origins as an optional typed config key", () => {
    const decode = Schema.decodeUnknownSync(
        Schema.Struct({
            disabledPlugins: HaumeaConfigSchema.fields.disabledPlugins,
        })
    );

    const selected = {
        disabledPlugins: [{ name: "rota", origin: "./plugins/rota.mjs" }],
    };

    expect(decode({})).toEqual({});
    expect(decode(selected)).toEqual(selected);
    expect(() => decode({ disabledPlugins: ["rota"] })).toThrow();
    expect(() => decode({ disabledPlugins: [{ name: "rota" }] })).toThrow();
    expect(JSON.stringify(configJsonSchema())).toContain('"disabledPlugins"');
});
