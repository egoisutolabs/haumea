// Owns deferred package imports after the loader releases its resolution hooks.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { pluginEntries } from "../../src/plugins/files.ts";
import { trustPlugins } from "../../src/plugins/trust.ts";
import { trustSetup } from "../support/plugin/trust.ts";

it("keeps captured helpers and package-local dependencies available after load", () => {
    const at = trustSetup("required");
    const root = join(at.directory, "node_modules", "reviewed-package");
    const dependency = join(root, "node_modules", "dependency");
    mkdirSync(dependency, { recursive: true });
    writeFileSync(
        join(root, "package.json"),
        '{"name":"reviewed-package","version":"1","exports":"./main.mjs"}'
    );
    writeFileSync(join(root, "helper.mjs"), "export const value = 'captured';");
    writeFileSync(
        join(dependency, "package.json"),
        '{"name":"dependency","exports":"./main.mjs"}'
    );
    writeFileSync(
        join(dependency, "main.mjs"),
        "export const value = 'external';"
    );
    writeFileSync(
        join(root, "main.mjs"),
        `export default h => h.plugin({name:'package',commands:[h.command({name:'later',description:'Read later.',run:() => h.Effect.flatMap(h.Effect.promise(async () => (await import('./helper.mjs')).value + ':' + (await import('dependency')).value), (text) => h.Effect.flatMap(h.CurrentCommand, (command) => command.say(text)))})]});`
    );
    trustPlugins(at.config, pluginEntries(at.config, ["reviewed-package"]));
    const load = new URL("../../src/plugins/load.ts", import.meta.url).href;
    const files = new URL("../../src/plugins/files.ts", import.meta.url).href;
    expect(() =>
        execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "--eval",
                `
        import assert from 'node:assert/strict';
        import { writeFileSync } from 'node:fs';
        import { Effect } from 'effect';
        import { loadPlugins } from ${JSON.stringify(load)};
        import { pluginFiles } from ${JSON.stringify(files)};
        const plugins = await Effect.runPromise(loadPlugins({ files: pluginFiles(${JSON.stringify(at.config)}, ['reviewed-package']) }));
        writeFileSync(${JSON.stringify(join(root, "helper.mjs"))}, "export const value = 'changed';");
        const said = [];
        await Effect.runPromise(plugins.find(p => p.name === 'package').commands[0].run([], { say: (text) => said.push(text), env: {}, cwd: '.', config: '', secrets: {}, settings: () => undefined }));
        assert.deepEqual(said, ['captured:external']);
    `,
            ],
            { cwd: new URL("../..", import.meta.url), stdio: "pipe" }
        )
    ).not.toThrow();
});
