// Owns the rule for tool servers: a server's texts are redacted for the env values of that server's config entry.
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { expect, it } from "vitest";
import { decodeConfig } from "../../src/app/config.ts";
import { envReferences } from "../../src/app/config/env.ts";
import { HealthBoard } from "../../src/core/health.ts";
import { toolServerRedactor } from "../../src/plugins/redact/handed.ts";
import { Toolbox, type McpServers } from "../../src/tools/mcp.ts";
import { toAgentTool } from "../../src/tools/mcp/tool.ts";

const key = "dd-api-key-12345";
const builds = "builds-token-777";
const deploys = "deploys-token-888";

const SERVER = fileURLToPath(
    new URL("../support/mcp-server.mjs", import.meta.url)
);

const config = await Effect.runPromise(
    decodeConfig(
        JSON.stringify({
            models: {
                url: "u",
                apiKey: "env:MODEL_KEY",
                worker: "w",
                assessor: "a",
            },
            sources: {},
            policy: { mode: "observe", rules: [], tools: [], sources: {} },
            mcp: [
                {
                    name: "builds",
                    command: process.execPath,
                    args: [SERVER],
                    env: { BUILDS_TOKEN: "env:BUILDS_TOKEN" },
                },
                {
                    name: "deploys",
                    command: process.execPath,
                    args: [SERVER],
                    env: { DEPLOYS_TOKEN: "env:DEPLOYS_TOKEN" },
                },
                {
                    name: "datadog",
                    url: "https://dd.example/mcp",
                    headers: { "DD-API-KEY": "env:DD_API_KEY" },
                },
            ],
        }),
        {
            MODEL_KEY: "MODEL_SECRET_456",
            DD_API_KEY: key,
            BUILDS_TOKEN: builds,
            DEPLOYS_TOKEN: deploys,
        }
    )
);

const redactOf = (index: number) =>
    toolServerRedactor(envReferences(config), index);

const layerOf = (servers: McpServers) =>
    Toolbox.layer(servers, [], redactOf).pipe(
        Layer.provideMerge(HealthBoard.layer),
        Layer.provide(Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer))
    );

/** Call one tool of the two real child servers of the config. */
const call = (name: string, args: Record<string, string>) =>
    Effect.runPromise(
        Effect.gen(function* () {
            const { tools } = yield* Toolbox;
            const tool = tools.find((candidate) => candidate.name === name);

            return tool === undefined
                ? yield* Effect.die(`no tool ${name}`)
                : yield* tool.run(args, { id: "c" });
        }).pipe(Effect.provide(layerOf(config.mcp ?? [])), Effect.scoped)
    );

it("redacts a tool server's own env value in what its tool answers", async () => {
    expect((await call("builds_env", { name: "BUILDS_TOKEN" })).text).toBe(
        "[redacted:env:BUILDS_TOKEN]"
    );
});

it("leaves the secrets of another server and of haumea as they are in a server's answer", async () => {
    const said = `${builds} ${deploys} MODEL_SECRET_456`;

    expect((await call("builds_echo", { text: said })).text).toBe(
        `[redacted:env:BUILDS_TOKEN] ${deploys} MODEL_SECRET_456`
    );
    expect((await call("deploys_echo", { text: said })).text).toBe(
        `${builds} [redacted:env:DEPLOYS_TOKEN] MODEL_SECRET_456`
    );
});

it("redacts a tool server's own header value in the description of its tool", () => {
    const tool = toAgentTool(
        "datadog",
        { use: () => Effect.die("not called") },
        {
            name: "search",
            description: `Search (auth ${key})`,
            inputSchema: { type: "object" },
        },
        redactOf(2)
    );

    expect(tool.description).toBe("Search (auth [redacted:env:DD_API_KEY])");
});

it("redacts the cause on the health board when a server refuses the connection with its key in the text", async () => {
    // A server that answers each request with an error that quotes the key it was sent.
    const server = createServer((request, response) => {
        let body = "";

        request.on("data", (chunk) => (body += String(chunk)));
        request.on("end", () => {
            response.setHeader("content-type", "application/json");
            response.end(
                JSON.stringify({
                    jsonrpc: "2.0",
                    id: JSON.parse(body).id,
                    error: {
                        code: -32000,
                        message: `key ${String(request.headers["dd-api-key"])} is not valid`,
                    },
                })
            );
        });
    });

    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();

    const port =
        address === null || typeof address === "string" ? 0 : address.port;

    const datadog = { ...config.mcp![2]!, url: `http://127.0.0.1:${port}/mcp` };

    try {
        const detail = await Effect.runPromise(
            Effect.gen(function* () {
                yield* Toolbox;

                return (yield* (yield* HealthBoard).all)["tools: datadog"]
                    ?.detail;
            }).pipe(
                // The server keeps its place in the list, so it keeps the redactor of its own entry.
                Effect.provide(
                    layerOf([
                        { ...datadog, name: "a" },
                        { ...datadog, name: "b" },
                        datadog,
                    ])
                ),
                Effect.scoped
            )
        );

        expect(detail).toContain("key [redacted:env:DD_API_KEY] is not valid");
        expect(detail).not.toContain(key);
    } finally {
        server.close();
    }
});
