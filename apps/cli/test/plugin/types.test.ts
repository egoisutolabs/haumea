// Check editor configuration and starter contracts with the actual TypeScript compiler.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import { loadPlugin, postSource, run } from "@haumea/core/testing";
import { command } from "../../src/cli/main.ts";
import type { Context } from "../../src/cli/context.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-plugin-types-"));

    const context: Context = {
        env: { HAUMEA_CONFIG: join(dir, "haumea.json") },
        cwd: tmpdir(),
        say: () => {},
        readSecret: async () => "",
    };

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return {
        dir,
        cli: (...words: ReadonlyArray<string>) =>
            command(context, ["plugin", ...words]),
    };
};

const diagnostics = (dir: string) => {
    const compiler = fileURLToPath(
        new URL("bin/tsc", import.meta.resolve("typescript/package.json"))
    );

    const result = spawnSync(
        process.execPath,
        [compiler, "-p", join(dir, "jsconfig.json"), "--pretty", "false"],
        { encoding: "utf8" }
    );

    if (result.error !== undefined) throw result.error;
    expect(result.stderr).toBe("");

    return { status: result.status, text: result.stdout };
};

it.each([false, true])(
    "checks a fresh starter and rejects a tool without a description (ts=%s)",
    async (typescript) => {
        const at = home();
        expect(
            await at.cli(
                "new",
                "rota",
                "--source",
                "--tool",
                "--hook",
                "--command",
                ...(typescript ? ["--ts"] : [])
            )
        ).toBe(0);

        const file = join(
            at.dir,
            "plugins",
            `rota.${typescript ? "ts" : "mjs"}`
        );

        const original = fs.readFileSync(file, "utf8");

        if (typescript) {
            expect(original).toContain(
                'import type { Api } from "@haumea/core/plugin"'
            );
            expect(original).not.toContain("@param");
        }

        fs.writeFileSync(
            join(at.dir, "plugins", "test-types.mjs"),
            '/** @type {import("@haumea/core/testing").Plugin} */\nexport const plugin = h => h.plugin({});\n'
        );
        expect(fs.existsSync(join(at.dir, "node_modules"))).toBe(false);
        expect(diagnostics(at.dir)).toEqual({ status: 0, text: "" });
        fs.writeFileSync(
            file,
            original.replace('description: "Repeat a text.",', "")
        );
        const invalid = diagnostics(at.dir);
        expect(invalid.status).not.toBe(0);
        expect(invalid.text).toMatch(
            /description.*missing|missing.*description/
        );
    },
    30000
);

it("loads a TypeScript starter with default parts and drops unrelated source events", async () => {
    const at = home();
    expect(await at.cli("new", "rota", "--ts")).toBe(0);
    const plugin = await run(loadPlugin(join(at.dir, "plugins", "rota.ts")));
    expect(plugin.tools).toHaveLength(1);
    expect(plugin.sources).toHaveLength(1);
    const source = plugin.sources[0];

    if (source === undefined) throw new Error("Missing source");

    expect(source.setup?.("ONCALL")).toMatchObject({
        settings: { secret: "env:ONCALL_SECRET" },
        policy: { allowed: [], bots: [], admission: {} },
        people: true,
    });

    const response = await run(
        postSource(
            source,
            { secret: "test" },
            { other: true },
            {
                headers: { "x-haumea-token": "test" },
            }
        )
    );

    expect(response.status).toBe(202);
    expect(response.admitted).toEqual([]);

    const accepted = await run(
        postSource(
            source,
            { secret: "test" },
            { thread: "ops", text: "hello" },
            {
                headers: { "x-haumea-token": "test" },
            }
        )
    );

    expect(accepted.status).toBe(202);
    expect(accepted.admitted).toHaveLength(1);
});
