// Check plugin client lifetime in the actual ask composition without a model request.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import { STARTER } from "../src/cli/init.ts";
import { fieldsAt, writeSetup } from "../src/cli/setup-file.ts";

it("opens a plugin client before an ask tool runs and closes it without Source listeners", () => {
    const directory = fs.mkdtempSync(join(tmpdir(), "haumea-ask-plugins-"));
    onTestFinished(() =>
        fs.rmSync(directory, { recursive: true, force: true })
    );
    const config = join(directory, "haumea.json");
    fs.mkdirSync(join(directory, "plugins"));
    fs.writeFileSync(
        join(directory, "plugins", "client.mjs"),
        `
        export default h => {
            let client;
            return h.plugin({name:"client",start:h.Effect.acquireRelease(
                h.Effect.sync(()=>{client={read:()=>"client ready"}; console.log("client opened");}),
                ()=>h.Effect.sync(()=>{client=undefined; console.log("client closed");})
            ),sources:[h.defineSource({kind:"no-listener",description:"No listener",settings:h.Schema.Struct({}),
                make:()=>({notes:"",scope:()=>({listened:true,observed:true}),run:h.Effect.sync(()=>console.log("listener started"))})})],
            tools:[h.tool({name:"client_read",description:"Read",parameters:h.Schema.Struct({}),
                run:()=>h.Effect.sync(()=>client.read())})]});
        };
    `
    );
    writeSetup(config, {
        ...STARTER,
        models: {
            url: "http://127.0.0.1:9",
            apiKey: "test",
            worker: "w",
            assessor: "a",
        },
        sources: {
            ...fieldsAt(STARTER, "sources"),
            incoming: { kind: "no-listener", settings: {} },
        },
        // No listener opens in this test: the start stops before it, or the harness has none.
        http: { port: 47612, adminPort: 0 },
    });

    const result = spawnSync(
        process.execPath,
        [
            "--import",
            new URL("./runtime-source-loader.mjs", import.meta.url).href,
            "--input-type=module",
            "-e",
            `
        import { Effect } from "effect";
        import { Toolbox } from "@haumea/core/tools/mcp.ts";
        import { App } from "./src/dev/layers.ts";
        import { terminal } from "./src/dev/terminal.ts";
        try {
            await Effect.runPromise(Effect.gen(function*(){
                const tools = yield* Toolbox;
                console.log(JSON.stringify(yield* tools.tools.find(t=>t.name==="client_read").run({})));
            }).pipe(Effect.provide(App), Effect.scoped));
        } finally { terminal.close(); }
        `,
        ],
        {
            cwd: fileURLToPath(new URL("..", import.meta.url)),
            env: { ...process.env, HAUMEA_CONFIG: config },
            encoding: "utf8",
            timeout: 10000,
        }
    );

    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('"text":"client ready"');
    expect(result.stdout).toContain("client opened");
    expect(result.stdout).toContain("client closed");
    expect(result.stdout).not.toContain("listener started");
    expect(result.stdout.indexOf("client opened")).toBeLessThan(
        result.stdout.indexOf("client ready")
    );
    expect(result.stdout.indexOf("client ready")).toBeLessThan(
        result.stdout.indexOf("client closed")
    );
}, 15000);
