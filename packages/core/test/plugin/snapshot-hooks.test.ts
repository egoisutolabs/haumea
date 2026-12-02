// Owns native hook release and process retention of imported snapshot trees.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { trustSetup } from "../support/plugin/trust.ts";

const runNative = (config: string, body: string) => {
    const load = new URL("../../src/plugins/load.ts", import.meta.url).href;
    const files = new URL("../../src/plugins/files.ts", import.meta.url).href;
    execFileSync(
        process.execPath,
        [
            "--input-type=module",
            "--eval",
            `
        import assert from 'node:assert/strict';
        import module from 'node:module';
        import * as fs from 'node:fs';
        import { dirname } from 'node:path';
        import { fileURLToPath } from 'node:url';
        import { Effect } from 'effect';
        let acquired = 0, released = 0;
        const register = module.registerHooks;
        module.registerHooks = (options) => {
            acquired++;
            const hooks = register(options);
            const release = hooks.deregister.bind(hooks);
            return { deregister: () => { released++; release(); } };
        };
        module.syncBuiltinESMExports();
        const { loadPlugins } = await import(${JSON.stringify(load)});
        const { pluginFiles } = await import(${JSON.stringify(files)});
        const config = ${JSON.stringify(config)};
        ${body}
    `,
        ],
        { cwd: new URL("../..", import.meta.url), stdio: "pipe" }
    );
};

it.each([false, true])(
    "releases resolution hooks after a load ends (failure: %s)",
    (fails) => {
        const at = trustSetup("required");

        if (fails)
            writeFileSync(
                at.file,
                "export default () => { throw new Error('factory failed'); };"
            );
        at.trust();
        expect(() =>
            runNative(
                at.config,
                `
        try { await Effect.runPromise(loadPlugins({ files: pluginFiles(config, []) })); }
        catch (error) { assert.match(String(error), /factory failed/); }
        // Two hooks: the snapshot's, which is released, and the host's shared entries, which stay for the process.
        assert.equal(acquired, 2);
        assert.equal(released, 1);
    `
            )
        ).not.toThrow();
    }
);

it("keeps an imported old tree after its lock entry is removed", () => {
    const at = trustSetup("required");
    writeFileSync(
        at.file,
        `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(at.marker)}, import.meta.url); export default h => h.plugin({name:'reviewed'});`
    );
    at.trust();
    expect(() =>
        runNative(
            at.config,
            `
        await Effect.runPromise(loadPlugins({ files: pluginFiles(config, []) }));
        const file = fileURLToPath(fs.readFileSync(${JSON.stringify(at.marker)}, 'utf8'));
        const old = new Date(Date.now() - 86400001);
        fs.utimesSync(dirname(file), old, old);
        fs.writeFileSync(dirname(config) + '/plugins.lock.json', JSON.stringify({version:1,plugins:{}}));
        fs.unlinkSync(${JSON.stringify(at.file)});
        await Effect.runPromise(loadPlugins({ files: pluginFiles(config, []) }));
        assert.ok(fs.existsSync(file));
    `
        )
    ).not.toThrow();
});
