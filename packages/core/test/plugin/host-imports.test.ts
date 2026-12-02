// A plugin file of a home imports the public entry and Effect with nothing installed, and gets the host's own
// copies. The loads run in a child process: the rule is a hook of Node's own module loader.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { trustSetup } from "../support/plugin/trust.ts";

const source = (path: string) =>
    new URL(`../../src/${path}`, import.meta.url).href;

/** A full Source as one TypeScript file, with the imports that a home has no package for. */
const FULL_SOURCE = `
import { defineSource, Inbox, listensToAll, type Plugin } from "@haumea/core/plugin";
import { Effect, Schema } from "effect";
import { HttpRouter } from "effect/http";

(globalThis as { seen?: object }).seen = { Inbox, Effect, HttpRouter };

const plugin: Plugin = () =>
    defineSource({
        kind: "signed",
        description: "A full Source in one file.",
        settings: Schema.Struct({}),
        make: () => ({ scope: listensToAll, notes: "none" }),
    });

export default plugin;
`;

/** Load the plugins of `config` with the real loader, then run `body` with `plugins` and `host` in scope. */
const load = (config: string, named: ReadonlyArray<string>, body: string) =>
    execFileSync(
        process.execPath,
        [
            "--disable-warning=ExperimentalWarning",
            "--input-type=module",
            "--eval",
            `
        import assert from 'node:assert/strict';
        import { Effect } from 'effect';
        import * as http from 'effect/http';
        import { loadPlugins } from ${JSON.stringify(source("plugins/load.ts"))};
        import { pluginFiles } from ${JSON.stringify(source("plugins/files.ts"))};
        import * as host from ${JSON.stringify(source("plugin.ts"))};
        const plugins = await Effect.runPromise(loadPlugins({ files: pluginFiles(${JSON.stringify(config)}, ${JSON.stringify(named)}) }));
        ${body}
    `,
        ],
        // The script itself imports Effect from the checkout. The plugins are in a home outside it.
        {
            cwd: new URL("../..", import.meta.url),
            encoding: "utf8",
            stdio: "pipe",
        }
    );

const SAME_AS_HOST = `
    assert.deepEqual(plugins.flatMap((plugin) => plugin.sources.map((kind) => kind.kind)), ['signed']);
    assert.equal(globalThis.seen.Inbox, host.Inbox);
    assert.equal(globalThis.seen.Effect, Effect);
    assert.equal(globalThis.seen.HttpRouter, http.HttpRouter);
`;

it.each(["off", "required"] as const)(
    "loads a TypeScript file of a home that imports the public entry and Effect (trust: %s)",
    (mode) => {
        const at = trustSetup(mode);
        const file = join(at.directory, "plugins", "signed.ts");

        // The setup's own starter is replaced: one plugin, written as its author would.
        writeFileSync(
            at.file,
            "export default (h) => h.plugin({ name: 'reviewed' });"
        );
        writeFileSync(file, FULL_SOURCE);
        at.trust();

        expect(() => load(at.config, [], SAME_AS_HOST)).not.toThrow();
    }
);

it("gives a package of the home its own installed Effect, and the host's when it has none", () => {
    const at = trustSetup("off");

    const packageAt = (name: string) => {
        const root = join(at.directory, "node_modules", name);

        mkdirSync(root, { recursive: true });
        writeFileSync(
            join(root, "package.json"),
            JSON.stringify({
                name,
                version: "1.0.0",
                type: "module",
                exports: "./main.mjs",
            })
        );
        writeFileSync(
            join(root, "main.mjs"),
            `import * as effect from 'effect'; (globalThis.packages ??= {})[${JSON.stringify(name)}] = effect; export default (h) => h.plugin({ name: ${JSON.stringify(name)} });`
        );

        return root;
    };

    const own = join(packageAt("with-effect"), "node_modules", "effect");

    packageAt("with-peer");
    mkdirSync(own, { recursive: true });
    writeFileSync(
        join(own, "package.json"),
        JSON.stringify({
            name: "effect",
            version: "0.0.1",
            type: "module",
            exports: "./index.mjs",
        })
    );
    writeFileSync(join(own, "index.mjs"), "export const mine = true;");

    expect(() =>
        load(
            at.config,
            ["with-effect", "with-peer"],
            `
        assert.equal(globalThis.packages['with-effect'].mine, true);
        assert.equal(globalThis.packages['with-peer'].Effect, Effect);
    `
        )
    ).not.toThrow();
});

it("leaves a file outside the home to Node's own resolution", () => {
    const at = trustSetup("off");
    const home = join(at.directory, "home");
    const file = join(at.directory, "elsewhere.mjs");

    mkdirSync(join(home, "plugins"), { recursive: true });
    writeFileSync(join(home, "haumea.json"), readFileSync(at.config, "utf8"));
    writeFileSync(join(home, "plugins", "signed.ts"), FULL_SOURCE);
    writeFileSync(file, "export * from '@haumea/core/plugin';");

    expect(() =>
        load(
            join(home, "haumea.json"),
            [],
            `${SAME_AS_HOST}
        await assert.rejects(import(${JSON.stringify(file)}), /Cannot find package '@haumea\\/core'/);`
        )
    ).not.toThrow();
});
