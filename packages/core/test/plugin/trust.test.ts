// Prove that required trust checks run before plugin code and preserve opt-in behavior.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Effect, Layer } from "effect";
import { expect, it } from "vitest";
import { HaumeaConfig, readConfig } from "../../src/app/config.ts";
import { configJsonSchema } from "../../src/app/config/json-schema.ts";
import {
    configuredPlugins,
    loadPlugins,
    Plugins,
} from "../../src/plugins/load.ts";
import { checkPluginTrust } from "../../src/plugins/trust/runtime.ts";
import { trustLockPath } from "../../src/plugins/trust.ts";
import { trustSetup } from "../support/plugin/trust.ts";

it.each([undefined, "off"] as const)(
    "loads without a lock when trust is %s",
    async (mode) => {
        const at = trustSetup(mode);
        writeFileSync(
            trustLockPath(at.config),
            "broken lock ignored while off"
        );
        await Effect.runPromise(loadPlugins({ files: at.files() }));
        expect(existsSync(at.marker)).toBe(true);
    }
);

it.each([false, true])(
    "refuses %s trusted history before any import in required mode",
    async (previouslyTrusted) => {
        const at = trustSetup("required");

        if (previouslyTrusted) {
            at.trust();
            writeFileSync(at.file, `${at.body}\n// edited after review`);
        }

        const failure = await Effect.runPromise(
            loadPlugins({ files: at.files() }).pipe(Effect.flip)
        );

        expect(failure.message).toContain(at.file);
        expect(failure.message).toContain("haumea plugin trust");
        expect(failure.message).toContain(
            previouslyTrusted ? "changed" : "new"
        );
        expect(existsSync(at.marker)).toBe(false);
    }
);

it("checks current bytes when loading, even after discovery", async () => {
    const at = trustSetup("required");
    at.trust();
    const files = at.files();
    writeFileSync(at.file, `${at.body}\n// changed after discovery`);
    await Effect.runPromise(loadPlugins({ files }).pipe(Effect.flip));
    expect(existsSync(at.marker)).toBe(false);
});

it("carries trust through the serving config layer and accepts reviewed bytes", async () => {
    const at = trustSetup("required");

    const config = await Effect.runPromise(
        readConfig({ HAUMEA_CONFIG: at.config }, at.directory)
    );

    const run = Effect.runPromise(
        Effect.gen(function* () {
            return yield* Plugins;
        }).pipe(
            Effect.provide(
                configuredPlugins([]).pipe(
                    Layer.provide(Layer.succeed(HaumeaConfig, config))
                )
            )
        )
    );

    await expect(run).rejects.toThrow("haumea plugin trust");
    expect(existsSync(at.marker)).toBe(false);
    at.trust();
    expect(
        await Effect.runPromise(loadPlugins({ files: config.plugins ?? [] }))
    ).toHaveLength(1);
    expect(readFileSync(at.marker, "utf8")).toBe("ran");
});

it("warns about changed files and continues importing", async () => {
    const at = trustSetup("warn");
    at.trust();
    writeFileSync(at.file, `${at.body}\n// changed`);
    expect(checkPluginTrust(at.files()).join("\n")).toContain("changed");
    await Effect.runPromise(loadPlugins({ files: at.files() }));
    expect(existsSync(at.marker)).toBe(true);
});

it.each(["warn", "required"] as const)(
    "handles an unreadable lock in %s mode",
    async (mode) => {
        const at = trustSetup(mode);
        writeFileSync(
            trustLockPath(at.config),
            '{"version":1,"plugins":{"x":{}}}'
        );

        if (mode === "required") {
            const error = await Effect.runPromise(
                loadPlugins({ files: at.files() }).pipe(Effect.flip)
            );

            expect(error.message).toContain(trustLockPath(at.config));
            expect(existsSync(at.marker)).toBe(false);
        } else {
            expect(checkPluginTrust(at.files()).join("\n")).toContain(
                "Cannot read plugin trust lock"
            );
            await Effect.runPromise(loadPlugins({ files: at.files() }));
            expect(existsSync(at.marker)).toBe(true);
        }
    }
);

it("does not require a lock entry for bundled plugins", async () => {
    const at = trustSetup("required");
    at.trust();

    const loaded = await Effect.runPromise(
        loadPlugins({
            files: at.files(),
            bundled: [
                {
                    name: "bundled",
                    plugin: (h) => h.plugin({ name: "bundled" }),
                },
            ],
        })
    );

    expect(loaded.map((entry) => entry.name)).toEqual(["bundled", "reviewed"]);
    expect(readFileSync(trustLockPath(at.config), "utf8")).not.toContain(
        "bundled"
    );
});

it("offers exactly the opt-in trust modes in the editor schema", () => {
    expect(configJsonSchema()).toMatchObject({
        properties: { pluginTrust: { enum: ["off", "warn", "required"] } },
    });
});
