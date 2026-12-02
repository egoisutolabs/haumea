// Owns executable checks of the guide's CLI path and referenced-secret diagnostics.
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { guardToolCall, loadPlugin, run } from "@haumea/core/testing";
import { afterEach, expect, it } from "vitest";
import { command } from "../../apps/cli/src/cli/main.ts";

const homes: string[] = [];

const home = async () => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-author-"));
    homes.push(directory);
    const config = join(directory, "haumea.json");
    const lines: string[] = [];

    const context = {
        cwd: directory,
        env: { HAUMEA_HOME: directory, HAUMEA_CONFIG: config, TOKEN: "a7b9" },
        say: (line: string) => {
            lines.push(line);
        },
        readSecret: async () => "",
    };

    expect(await command(context, ["init"])).toBe(0);

    return { directory, config, context, lines };
};

afterEach(() => {
    for (const directory of homes.splice(0))
        rmSync(directory, { recursive: true, force: true });
});

it("follows Start here command by command: a starter, its tests with nothing installed, the list and the tool's rule", async () => {
    const { directory, config, context, lines } = await home();

    expect(await command(context, ["plugin", "new", "demo"])).toBe(0);

    const file = join(directory, "plugins/demo.mjs");

    expect(existsSync(join(directory, "plugins/demo.test.mjs"))).toBe(true);
    writeFileSync(
        file,
        readFileSync(file, "utf8").replace(
            "Repeat a text.",
            "Repeat the supplied text."
        )
    );

    // The home is outside the repository and has no node_modules: the command finds haumea for the tests.
    expect(existsSync(join(directory, "node_modules"))).toBe(false);
    expect(await command(context, ["plugin", "test"])).toBe(0);

    expect(await command(context, ["plugin", "list"])).toBe(0);
    expect(lines.join("\n")).toContain("plugin_demo_echo");

    const plugin = await run(loadPlugin(file));
    const call = { tool: "plugin_demo_echo", args: { text: "hello" } };

    expect(
        (await run(guardToolCall(plugin, { ...call, policy: { tools: [] } })))
            .tier
    ).toBe("deny");
    expect(await command(context, ["policy", "tool", call.tool, "read"])).toBe(
        0
    );
    expect(readFileSync(config, "utf8")).toContain(
        '"tool": "plugin_demo_echo"'
    );
    expect(readFileSync(config, "utf8")).toContain('"tier": "read"');
    // The last step, `haumea ask --offline`, runs in a process of its own: the tests of the `haumea` command
    // drive it with the same `call` line.
    expect(
        await run(
            guardToolCall(plugin, {
                ...call,
                policy: { tools: [{ tool: call.tool, tier: "read" }] },
            })
        )
    ).toMatchObject({ output: { text: "hello", isError: false } });
}, 60_000);

it("redacts a four-character env secret when CLI plugin construction fails", async () => {
    const { directory, config, context, lines } = await home();
    expect(await command(context, ["plugin", "new", "private", "--tool"])).toBe(
        0
    );
    writeFileSync(
        join(directory, "plugins/private.mjs"),
        `
        export default h => h.configure({ settings: h.Settings()("private", h.Schema.Struct({ token: h.Schema.String })),
            make: ({ token }) => { throw new TypeError("Failed to parse URL from " + token); }
        });
    `
    );
    writeFileSync(
        config,
        readFileSync(config, "utf8").replace(
            '"mcp": []',
            '"mcp": [], "pluginSettings": { "private": { "token": "env:TOKEN" } }'
        )
    );
    expect(await command(context, ["plugin", "check"])).toBe(1);
    const output = lines.join("\n");
    expect(output).toContain("[redacted:env:TOKEN]");
    expect(output).not.toContain("a7b9");
});
