// A plugin's data directory has the name of its file or package (K101). Two plugins that would get one directory
// are refused before any of them runs, and each loaded plugin says where its directory is without making it.
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { loadPlugins } from "../../src/plugins/load.ts";
import { unconfiguredFiles } from "../../src/plugins/trust/runtime.ts";

const setup = () => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-data-shared-"));

    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));

    const file = (folder: string, name: string, plugin: string) => {
        const path = join(directory, folder, name);

        mkdirSync(join(directory, folder), { recursive: true });
        writeFileSync(
            path,
            `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(`${path}.ran`)}, "ran"); export default (haumea) => haumea.plugin({ name: ${JSON.stringify(plugin)} });`
        );

        return path;
    };

    return { directory, file, dataRoot: join(directory, "state", "plugins") };
};

it("refuses two plugin files with one name in two folders, before either runs, and names the directory", async () => {
    const at = setup();
    const first = at.file("plugins", "todo.mjs", "todo");
    const second = at.file("team", "todo.mjs", "team-todo");

    const failure = await Effect.runPromise(
        Effect.flip(
            loadPlugins({
                files: unconfiguredFiles([first, second]),
                dataRoot: at.dataRoot,
            })
        )
    );

    expect(failure.message).toBe(
        `The plugins ${first} and ${second} would share one data directory, ${join(at.dataRoot, "todo")}: the directory has the name of the plugin's file or package. Rename one of the two files. No plugin was loaded.`
    );
    expect(existsSync(`${first}.ran`)).toBe(false);
    expect(existsSync(`${second}.ran`)).toBe(false);
});

it("counts names that differ only in capitals as one directory, and a bundled plugin's name too", async () => {
    const at = setup();
    const lower = at.file("plugins", "todo.mjs", "todo");
    const upper = at.file("team", "Todo.mjs", "team-todo");

    const failure = await Effect.runPromise(
        Effect.flip(
            loadPlugins({
                files: unconfiguredFiles([lower, upper]),
                dataRoot: at.dataRoot,
            })
        )
    );

    expect(failure.message).toContain("would share one data directory");

    const bundled = await Effect.runPromise(
        Effect.flip(
            loadPlugins({
                files: unconfiguredFiles([lower]),
                bundled: [
                    { name: "todo", plugin: (haumea) => haumea.plugin({}) },
                ],
                dataRoot: at.dataRoot,
            })
        )
    );

    expect(bundled.message).toContain(
        `The plugins todo and ${lower} would share one data directory`
    );
});

it("says where each plugin's data directory is, and makes none by saying it", async () => {
    const at = setup();
    const first = at.file("plugins", "my-todo.mjs", "todo");
    const second = at.file("plugins", "pager.mjs", "pager");

    const plugins = await Effect.runPromise(
        loadPlugins({
            files: unconfiguredFiles([first, second]),
            dataRoot: at.dataRoot,
        })
    );

    // The directory has the file's name, not the plugin's.
    expect(plugins.map((plugin) => [plugin.name, plugin.dataPath?.()])).toEqual(
        [
            ["todo", join(at.dataRoot, "my-todo")],
            ["pager", join(at.dataRoot, "pager")],
        ]
    );
    expect(existsSync(at.dataRoot)).toBe(false);
});
