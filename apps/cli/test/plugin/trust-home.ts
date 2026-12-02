// Build trust-command setups and simulate npm installs with real package files.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, vi } from "vitest";
import { command } from "../../src/cli/main.ts";
import { fieldsAt, readSetup, writeSetup } from "../../src/cli/setup-file.ts";
import { thisComputer } from "../../src/cli/system.ts";

/** Create a setup whose plugin writes a marker on import, with no external services. */
export const trustHome = () => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-cli-trust-"));
    const config = join(directory, "custom.json");
    const file = join(directory, "plugins", "reviewed.mjs");
    const marker = join(directory, "imported");
    const said: Array<string> = [];
    const body = `import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(marker)}, 'ran'); export default h => h.plugin({name:'reviewed'});`;
    mkdirSync(join(directory, "plugins"));
    writeFileSync(file, body);
    writeSetup(config, {
        models: {
            url: "http://localhost",
            apiKey: "test",
            worker: "test",
            assessor: "test",
        },
        sources: {},
        policy: { mode: "off", rules: [], sources: {}, tools: [] },
    });

    const install = (root: string, name: string, version: string, api = 1) => {
        const target = join(root, "node_modules", name);
        mkdirSync(target, { recursive: true });
        writeSetup(join(target, "package.json"), {
            name,
            version,
            exports: "./index.mjs",
        });
        writeFileSync(
            join(target, "index.mjs"),
            `export default h => h.plugin({ name: ${JSON.stringify(name)}, api: ${api} });`
        );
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
        const name = split > 0 ? spec.slice(0, split) : spec;
        const version = split > 0 ? spec.slice(split + 1) : "1.0.0";
        install(
            args[args.indexOf("--prefix") + 1] ?? directory,
            name,
            version === "latest" ? "2.0.0" : version
        );

        return { code: 0, text: "installed" };
    });

    const context = {
        cwd: tmpdir(),
        env: { HAUMEA_CONFIG: config },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
        system: { ...thisComputer(), run },
    };

    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));

    return {
        directory,
        config,
        file,
        marker,
        body,
        said,
        run,
        install,
        context,
        cli: (...words: Array<string>) => command(context, words),
        configure: (fields: Parameters<typeof writeSetup>[1]) =>
            writeSetup(config, { ...readSetup(config), ...fields }),
    };
};
