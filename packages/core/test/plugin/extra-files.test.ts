// Tests of the extra plugin files of one run (`haumea ask --plugin`): they load after the setup's own, the config
// is not changed, and a setup that trusts only locked plugins refuses a file that is not in its lock.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect, Layer } from "effect";
import { expect, it } from "vitest";
import { HaumeaConfig, readConfig } from "../../src/app/config.ts";
import { configuredPlugins, Plugins } from "../../src/plugins/load.ts";
import { trustSetup } from "../support/plugin/trust.ts";

const loaded = async (
    at: ReturnType<typeof trustSetup>,
    extraFiles: ReadonlyArray<string>
) => {
    const config = await Effect.runPromise(
        readConfig({ HAUMEA_CONFIG: at.config }, at.directory)
    );

    return Effect.runPromise(
        Effect.gen(function* () {
            return (yield* Plugins).map((plugin) => plugin.name);
        }).pipe(
            Effect.provide(
                configuredPlugins([], new Set(), { extraFiles }).pipe(
                    Layer.provide(Layer.succeed(HaumeaConfig, config))
                )
            )
        )
    );
};

const tryout = (at: ReturnType<typeof trustSetup>): string => {
    const file = join(at.directory, "tryout.mjs");

    writeFileSync(
        file,
        `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(`${file}.ran`)}, "ran"); export default (haumea) => haumea.plugin({ name: "tryout" });`
    );

    return file;
};

it("loads the extra files after the setup's own, and leaves the config file as it was", async () => {
    const at = trustSetup(undefined);
    const before = readFileSync(at.config, "utf8");
    const own = await loaded(at, []);

    expect(own).not.toContain("tryout");
    expect(await loaded(at, [tryout(at)])).toEqual([...own, "tryout"]);
    expect(readFileSync(at.config, "utf8")).toBe(before);
});

it("refuses an extra file that is not in the lock of a setup that requires trust, before any import", async () => {
    const at = trustSetup("required");

    at.trust();

    const file = tryout(at);

    await expect(loaded(at, [file])).rejects.toThrow(file);
    await expect(loaded(at, [file])).rejects.toThrow("haumea plugin trust");
    expect(existsSync(`${file}.ran`)).toBe(false);
});
