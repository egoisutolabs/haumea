// Own native Node loads because Vitest's module loader does not run Node resolution hooks.
import { execFileSync } from "node:child_process";

/** Run the real loader with native import resolution and a fresh module cache. */
export const loadTrustedNative = (
    config: string,
    named: ReadonlyArray<string> = []
): void => {
    const load = new URL("../../../src/plugins/load.ts", import.meta.url).href;

    const files = new URL("../../../src/plugins/files.ts", import.meta.url)
        .href;

    execFileSync(
        process.execPath,
        [
            "--input-type=module",
            "--eval",
            `
        import { Effect } from 'effect';
        import { loadPlugins } from ${JSON.stringify(load)};
        import { pluginFiles } from ${JSON.stringify(files)};
        await Effect.runPromise(loadPlugins({ files: pluginFiles(${JSON.stringify(config)}, ${JSON.stringify(named)}) }));
    `,
        ],
        { stdio: "pipe", cwd: new URL("../../..", import.meta.url) }
    );
};
