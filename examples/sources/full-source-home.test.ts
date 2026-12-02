// The full Source is copied into a home outside the checkout, where nothing is installed, and loads there: its
// imports of `@haumea/core/plugin`, `effect` and `effect/http` are the host's own. The load runs in a child
// process, because the rule is a hook of Node's module loader.
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";

const core = (path: string) =>
    new URL(`../../packages/core/src/${path}`, import.meta.url).href;

it("loads from a home with no node_modules and admits a signed event there", () => {
    const home = mkdtempSync(join(tmpdir(), "haumea-full-source-"));
    const config = join(home, "haumea.json");

    const body = JSON.stringify({
        id: "event-7",
        case: "42",
        text: "Investigate.",
    });

    onTestFinished(() => rmSync(home, { recursive: true, force: true }));
    mkdirSync(join(home, "local"));
    cpSync(
        fileURLToPath(new URL("./full-source", import.meta.url)),
        join(home, "local", "signed-cases"),
        { recursive: true }
    );
    writeFileSync(
        config,
        JSON.stringify({
            plugins: ["./local/signed-cases/index.ts"],
            models: {
                url: "http://localhost",
                apiKey: "k",
                worker: "w",
                assessor: "a",
            },
            sources: {},
            policy: { mode: "off", rules: [], sources: {}, tools: [] },
        })
    );

    const output = execFileSync(
        process.execPath,
        [
            "--disable-warning=ExperimentalWarning",
            "--input-type=module",
            "--eval",
            `
        import { Effect } from 'effect';
        import { loadPlugins } from ${JSON.stringify(core("plugins/load.ts"))};
        import { pluginFiles } from ${JSON.stringify(core("plugins/files.ts"))};
        import { postSource } from ${JSON.stringify(core("testing.ts"))};
        const config = ${JSON.stringify(config)};
        const [plugin] = await Effect.runPromise(loadPlugins({ files: pluginFiles(config, ['./local/signed-cases/index.ts']) }));
        const result = await Effect.runPromise(postSource(plugin.sources[0], { secret: 'signing-key', endpoint: 'https://cases.test' }, undefined, {
            id: 'ops',
            rawBody: ${JSON.stringify(body)},
            headers: { 'x-case-signature': ${JSON.stringify(createHmac("sha256", "signing-key").update(body).digest("hex"))} },
        }));
        console.log(JSON.stringify({ status: result.status, ids: result.admitted.map((trigger) => trigger.id) }));
    `,
        ],
        {
            cwd: fileURLToPath(new URL("../../packages/core", import.meta.url)),
            encoding: "utf8",
            stdio: "pipe",
        }
    );

    expect(existsSync(join(home, "node_modules"))).toBe(false);
    expect(JSON.parse(output)).toEqual({ status: 202, ids: ["ops:event-7"] });
});
