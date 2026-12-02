// Owns checks of what the plugin inventory says of the setup: trust, the data directory and the settings.
import { Effect, Schema } from "effect";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { pluginView } from "../../src/admin/plugins.ts";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";

const home = () => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-inventory-"));
    const config = join(directory, "haumea.json");

    writeFileSync(config, JSON.stringify({ pluginTrust: "warn" }));

    return { directory, config };
};

it("names a secret of a plugin's settings by its variable and says whether a person accepted its files", async () => {
    const { directory, config } = home();
    const origin = join(directory, "plugins", "pager.mjs");

    writeFileSync(
        join(directory, "plugins.lock.json"),
        JSON.stringify({
            version: 1,
            plugins: { "./plugins/pager.mjs": { files: {} } },
        })
    );

    const view = await Effect.runPromise(
        pluginView(
            loadedPlugin(origin, API.plugin({ name: "pager" }), () =>
                join(directory, "state", "plugins", "pager")
            ),
            0,
            {
                config,
                settings: {
                    pager: { url: "https://pager.example", key: "k-1" },
                },
                references: [
                    {
                        name: "PAGER_KEY",
                        value: "k-1",
                        path: ["pluginSettings", "pager", "key"],
                    },
                ],
            }
        )
    );

    expect(view.trust).toEqual({ state: "trusted", mode: "warn" });
    expect(view.settings?.given).toEqual([
        { name: "url", value: "https://pager.example" },
        { name: "key", value: "env:PAGER_KEY", env: "PAGER_KEY" },
    ]);
    expect(JSON.stringify(view)).not.toContain("k-1");
});

it("says that the files of a plugin with no record in the lock were not checked", async () => {
    const { directory, config } = home();

    const view = await Effect.runPromise(
        pluginView(
            loadedPlugin(
                join(directory, "plugins", "new.mjs"),
                API.plugin({
                    name: "new",
                    tools: [
                        API.tool({
                            name: "new_read",
                            description: "Read",
                            parameters: Schema.Struct({}),
                            run: () => Effect.succeed("ok"),
                        }),
                    ],
                })
            ),
            0,
            { config, settings: {}, references: [] }
        )
    );

    expect(view.trust).toEqual({ state: "unchecked", mode: "warn" });
    expect(view.settings).toEqual({ given: [], notGiven: [], faults: [] });
});

it("answers no trust and no settings in a process without a setup", async () => {
    const view = await Effect.runPromise(
        pluginView(loadedPlugin("@team/queue", API.plugin({ name: "queue" })))
    );

    expect(view.trust).toBeUndefined();
    expect(view.settings).toBeUndefined();
    // The answer is JSON: a part that is not there is not in it.
    expect(JSON.parse(JSON.stringify(view))).not.toHaveProperty("trust");
});
