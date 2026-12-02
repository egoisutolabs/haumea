// Every CLI entry rejects plugins that claim a command owned by the host.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Effect, Layer } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { HaumeaConfig, readConfig } from "@haumea/core/app/config.ts";
import { configuredPlugins, Plugins } from "@haumea/core/plugins/load.ts";
import { loadPlugin, run } from "@haumea/core/testing";
import { BUNDLED } from "../../src/bundled.ts";
import { RESERVED } from "../../src/cli/host-commands.ts";
import { STARTER } from "../../src/cli/init.ts";
import { command } from "../../src/cli/main.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

it.each(["help", "doctor", "serve", "ask"])(
    "refuses the reserved command %s in inventory, doctor, runtime and tests",
    async (name) => {
        const directory = fs.mkdtempSync(
            join(tmpdir(), "haumea-reservations-")
        );

        onTestFinished(() =>
            fs.rmSync(directory, { recursive: true, force: true })
        );
        const file = join(directory, "haumea.json");
        const plugin = join(directory, "plugins", "reserved.mjs");
        fs.mkdirSync(join(directory, "plugins"));
        fs.writeFileSync(
            plugin,
            `export default h => h.plugin({ commands: [h.command({ name: "${name}", description: "Reserved", run: () => h.Effect.sync(() => {}) })] });`
        );
        writeSetup(file, {
            ...STARTER,
            models: {
                url: "http://127.0.0.1:9",
                apiKey: "test",
                worker: "w",
                assessor: "a",
            },
        });
        const said: Array<string> = [];

        const context = {
            env: { HAUMEA_CONFIG: file },
            cwd: directory,
            say: (text: string) => {
                said.push(text);
            },
            readSecret: async () => "",
        };

        for (const words of [
            ["plugin", "list"],
            ["doctor"],
            ["other-command"],
        ]) {
            said.length = 0;
            expect(await command(context, words)).toBe(1);
            expect(said.join("\n")).toContain(
                `command "${name}", which is there already`
            );
        }

        const config = await Effect.runPromise(
            readConfig(context.env, directory)
        );

        await expect(
            Effect.runPromise(
                Plugins.pipe(
                    Effect.provide(configuredPlugins(BUNDLED, RESERVED)),
                    Effect.provide(Layer.succeed(HaumeaConfig, config))
                )
            )
        ).rejects.toThrow(`command "${name}"`);

        for (const from of [plugin, pathToFileURL(plugin)])
            await expect(
                run(loadPlugin(from, { reserved: RESERVED }))
            ).rejects.toThrow(`command "${name}"`);
    }
);

it("always rejects the host tool namespace, even without command reservations", async () => {
    await expect(
        run(
            loadPlugin((h) =>
                h.plugin({
                    tools: [
                        h.tool({
                            name: "haumea_repair",
                            description: "Repair",
                            parameters: h.Schema.Struct({}),
                            run: () => h.Effect.succeed(""),
                        }),
                    ],
                })
            )
        )
    ).rejects.toThrow("haumea_");
});
