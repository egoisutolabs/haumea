// The actual serve and terminal compositions reject host command collisions before starting.
//
// Each case starts a child process that loads the whole runtime from its sources. Alone that takes about a second;
// under the parallel runs of `pnpm check` it took more than five once, and the child was killed before it had said
// anything. The child's limits are therefore far above what a start takes and under the test's own limit, which is
// the one of the package's vitest config (30 seconds), not a shorter one of this file.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import { STARTER } from "../../src/cli/init.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

/** How long the child process has. Under the test limit of `vitest.config.ts`, so a slow start fails with its output. */
const CHILD_MS = 25_000;

/** How long the terminal composition has to build inside the child: the collision ends the build long before. */
const BUILD_SECONDS = 20;

it.each(["serve", "terminal"])(
    "rejects a host command in the %s composition",
    (part) => {
        const directory = fs.mkdtempSync(
            join(tmpdir(), "haumea-runtime-reservations-")
        );

        onTestFinished(() =>
            fs.rmSync(directory, { recursive: true, force: true })
        );
        const config = join(directory, "haumea.json");
        fs.mkdirSync(join(directory, "plugins"));
        fs.writeFileSync(
            join(directory, "plugins", "reserved.mjs"),
            'export default h => h.plugin({ commands: [h.command({ name: "help", description: "Reserved", run: () => h.Effect.sync(() => {}) })] });'
        );
        writeSetup(config, {
            ...STARTER,
            models: {
                url: "http://127.0.0.1:9",
                apiKey: "test",
                worker: "w",
                assessor: "a",
            },
            // No listener opens in this test: the start stops before it, or the harness has none.
            http: { port: 47611, adminPort: 0 },
        });

        const code =
            part === "serve"
                ? 'await import("./src/serve.ts");'
                : `import { Effect, Layer } from "effect"; import { App } from "./src/dev/layers.ts"; await Effect.runPromise(Layer.build(App).pipe(Effect.scoped, Effect.timeout("${BUILD_SECONDS} seconds")));`;

        const result = spawnSync(
            process.execPath,
            [
                "--import",
                new URL("../runtime-source-loader.mjs", import.meta.url).href,
                "--input-type=module",
                "-e",
                code,
            ],
            {
                cwd: fileURLToPath(new URL("../..", import.meta.url)),
                env: { ...process.env, HAUMEA_CONFIG: config },
                encoding: "utf8",
                timeout: CHILD_MS,
            }
        );

        // A child that was killed at its limit says what it had printed, not only ETIMEDOUT.
        expect(
            result.error,
            `the child did not end in ${CHILD_MS} ms:\n${result.stdout}${result.stderr}`
        ).toBeUndefined();
        expect(result.status).toBe(1);
        expect(result.stdout + result.stderr).toContain(
            'command "help", which is there already'
        );
    }
);
