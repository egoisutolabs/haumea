// The Toolbox: every tool an agent can call under the tool guard. The tools of the MCP servers (Datadog, Jenkins,
// Jira) come through Effect's MCP client; a plugin's tools are given as they are.
import { Context, Effect, Layer } from "effect";
import { type AgentTool, HOST_TOOL_PREFIX } from "../agent/tool.ts";
import { connect } from "./mcp/connect.ts";
import type { McpServers } from "./mcp/servers.ts";
import type { ServerRedactor } from "./mcp/tool.ts";

export { ToolServerWaits, toolServerBoardName } from "./mcp/connect.ts";

export { childEnv, INHERITED_ENV } from "./mcp/connect.ts";

export { McpServers } from "./mcp/servers.ts";

export { resultText, type ServerRedactor } from "./mcp/tool.ts";

/**
 * The tools of the plugins and of every configured MCP server. Read `tools` at each use, not one time: a server that was down at the
 * start adds its tools when it connects. The clients close when the layer closes.
 */
export class Toolbox extends Context.Service<
    Toolbox,
    { readonly tools: ReadonlyArray<AgentTool> }
>()("haumea/Toolbox") {
    /**
     * Connect to the given MCP servers. A server that does not connect does not stop the start: haumea runs
     * without its tools, the health board says so, and a loop in the background keeps trying. The tool list of a
     * server is read one time, when it first connects. `own` are tools that need no server, such as a plugin's:
     * they are there from the start and keep their names. `redactOf` answers the redactor of the server at an
     * index of `servers`: the texts of that server are redacted for the secrets the config gave to it.
     */
    static readonly layer = (
        servers: McpServers,
        own: ReadonlyArray<AgentTool> = [],
        redactOf: (index: number) => ServerRedactor = () => (text) => text
    ) =>
        Layer.effect(
            Toolbox,
            Effect.gen(function* () {
                let late: ReadonlyArray<AgentTool> = [];
                const names = new Set(own.map((tool) => tool.name));

                // A tool's name is the server's and its own, cut to what a provider allows, so two tools can get
                // one name. A provider refuses a request with two tools of a name, and a rule could not tell them
                // apart: the first keeps the name, and the other is left out and named in the log. So is a tool
                // whose name starts with `haumea_`, such as a tool `report` of a server named `haumea`.
                const distinct = (
                    server: string,
                    tools: ReadonlyArray<AgentTool>
                ) =>
                    Effect.gen(function* () {
                        const kept = tools.filter((tool) => {
                            // A name of the host's namespace would run as a host tool, outside the guard.
                            if (
                                tool.name.startsWith(HOST_TOOL_PREFIX) ||
                                names.has(tool.name)
                            )
                                return false;

                            names.add(tool.name);

                            return true;
                        });

                        const left = tools.filter(
                            (tool) => !kept.includes(tool)
                        );

                        if (left.length > 0)
                            yield* Effect.logWarning(
                                "tools left out: each has the name of another tool, or a name of haumea's own tools",
                                {
                                    server,
                                    tools: left.map((tool) => tool.name),
                                }
                            );

                        return kept;
                    });

                const first = yield* Effect.forEach(
                    servers,
                    (server, index) =>
                        connect(
                            server,
                            (tools) =>
                                Effect.map(
                                    distinct(server.name, tools),
                                    (kept) => {
                                        late = [...late, ...kept];
                                    }
                                ),
                            redactOf(index)
                        ).pipe(Effect.map((tools) => ({ server, tools }))),
                    { concurrency: "unbounded" }
                );

                // In the order of the config, so the same tool keeps the name at each start.
                const atStart = [
                    ...own,
                    ...(yield* Effect.forEach(first, (found) =>
                        distinct(found.server.name, found.tools)
                    )).flat(),
                ];

                return {
                    get tools() {
                        return late.length === 0
                            ? atStart
                            : [...atStart, ...late];
                    },
                };
            })
        );
}

// The "connected systems" text: which systems a model can reach through the tools it has.

/**
 * Tell a model which systems it can reach, so it never promises or asks for data it has no tool to read.
 * The executor and the assessor both use this text.
 */
export const connectedSystems = (tools: ReadonlyArray<AgentTool>): string => {
    const servers = Array.from(
        new Set(tools.map((tool) => tool.name.split("_")[0] ?? ""))
    );

    return servers.length === 0
        ? "Connected systems: none. There are no Datadog, Jenkins or Jira tools now. Say so when a request needs them."
        : `Connected systems (MCP servers): ${servers.join(", ")}. There are no tools for other systems.`;
};
