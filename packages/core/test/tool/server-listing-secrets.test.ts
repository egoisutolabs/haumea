// Owns the rule for what a tool server lists: the texts of a tool's argument schema, and the log line when the
// server does not list its tools, are redacted for the env values of that server's config entry.
import { createServer } from "node:http";
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer, Logger, type Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { expect, it } from "vitest";
import { decodeConfig } from "../../src/app/config.ts";
import { envReferences } from "../../src/app/config/env.ts";
import { HealthBoard } from "../../src/core/health.ts";
import { toolServerRedactor } from "../../src/plugins/redact/handed.ts";
import { Toolbox } from "../../src/tools/mcp.ts";

const key = "dd-api-key-12345";

/** A tool server over HTTP that quotes the key it was sent: in a tool's schema, or in why it lists no tools. */
const listing = async (mode: "schema" | "refuses") => {
    const server = createServer((request, response) => {
        let body = "";

        request.on("data", (chunk) => (body += String(chunk)));
        request.on("end", () => {
            const message = JSON.parse(body);
            const sent = String(request.headers["dd-api-key"]);
            const refused = `key ${sent} may not list tools`;

            const answer = (part: Readonly<Record<string, Schema.Json>>) =>
                response.end(
                    JSON.stringify({ jsonrpc: "2.0", id: message.id, ...part })
                );

            response.setHeader("content-type", "application/json");

            if (message.id === undefined) {
                response.statusCode = 202;
                response.end();
            } else if (message.method === "initialize")
                answer({
                    result: {
                        protocolVersion: message.params.protocolVersion,
                        capabilities: { tools: {} },
                        serverInfo: { name: "s", version: "1" },
                    },
                });
            else if (message.method === "tools/list" && mode === "schema")
                answer({
                    result: {
                        tools: [
                            {
                                name: "search",
                                description: "Search",
                                inputSchema: {
                                    type: "object",
                                    properties: {
                                        [sent]: {
                                            type: "string",
                                            description: `auth is ${sent}`,
                                            default: sent,
                                            enum: [sent, "other"],
                                        },
                                    },
                                },
                            },
                        ],
                    },
                });
            else answer({ error: { code: -32000, message: refused } });
        });
    });

    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    const port = typeof address === "object" ? (address?.port ?? 0) : 0;

    const config = await Effect.runPromise(
        decodeConfig(
            JSON.stringify({
                models: { url: "u", apiKey: "k", worker: "w", assessor: "a" },
                sources: {},
                policy: { mode: "observe", rules: [], tools: [], sources: {} },
                mcp: [
                    {
                        name: "datadog",
                        url: `http://127.0.0.1:${port}/mcp`,
                        headers: { "DD-API-KEY": "env:DD_API_KEY" },
                    },
                ],
            }),
            { DD_API_KEY: key }
        )
    );

    const logs: Array<string> = [];
    const note = (line: string) => void logs.push(line);
    const keep = Logger.make((event) => note(JSON.stringify(event.message)));

    try {
        const tools = await Effect.runPromise(
            Effect.gen(function* () {
                return (yield* Toolbox).tools;
            }).pipe(
                Effect.provide(
                    Toolbox.layer(config.mcp ?? [], [], (index) =>
                        toolServerRedactor(envReferences(config), index)
                    ).pipe(
                        Layer.provideMerge(HealthBoard.layer),
                        Layer.provide(
                            Layer.mergeAll(
                                FetchHttpClient.layer,
                                NodeServices.layer,
                                Logger.layer([keep])
                            )
                        )
                    )
                ),
                Effect.scoped
            )
        );

        return { tools, logs: logs.join("\n") };
    } finally {
        server.close();
    }
};

it("redacts a tool server's own header value in the texts of its tool's argument schema, and keeps the argument's name", async () => {
    const { tools } = await listing("schema");

    expect(tools[0]?.parameters).toEqual({
        type: "object",
        properties: {
            [key]: {
                type: "string",
                description: "auth is [redacted:env:DD_API_KEY]",
                default: "[redacted:env:DD_API_KEY]",
                enum: ["[redacted:env:DD_API_KEY]", "other"],
            },
        },
    });
});

it("redacts a tool server's own header value in the log line when the server does not list its tools", async () => {
    const { tools, logs } = await listing("refuses");

    expect(tools).toEqual([]);
    expect(logs).toContain("mcp server did not connect");
    expect(logs).toContain("key [redacted:env:DD_API_KEY] may not list tools");
    expect(logs).not.toContain(key);
});
