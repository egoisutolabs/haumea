// The Toolbox: the MCP servers (Datadog, Jenkins, Jira) and their tools, through Effect's MCP client.
import { Context, Effect, Layer } from "effect";
import type { AgentTool } from "../agent/tool.ts";
import { connect } from "./mcp-connect.ts";
import type { McpServers } from "./mcp-servers.ts";

export { connectedSystems } from "./connected-systems.ts";

export { ToolServerWaits, toolServerBoardName } from "./mcp-connect.ts";

export { childEnv, INHERITED_ENV } from "./mcp-env.ts";

export { McpServers } from "./mcp-servers.ts";

export { resultText } from "./mcp-tool.ts";

/**
 * The tools of every configured MCP server. Read `tools` at each use, not one time: a server that was down at the
 * start adds its tools when it connects. The clients close when the layer closes.
 */
export class Toolbox extends Context.Service<
    Toolbox,
    { readonly tools: ReadonlyArray<AgentTool> }
>()("haumea/Toolbox") {
    /**
     * Connect to the given MCP servers. A server that does not connect does not stop the start: haumea runs
     * without its tools, the health board says so, and a loop in the background keeps trying. The tool list of a
     * server is read one time, when it first connects.
     */
    static readonly layer = (servers: McpServers) =>
        Layer.effect(
            Toolbox,
            Effect.gen(function* () {
                let late: ReadonlyArray<AgentTool> = [];
                const names = new Set<string>();

                // A tool's name is the server's and its own, cut to what a provider allows, so two tools can get
                // one name. A provider refuses a request with two tools of a name, and a rule could not tell them
                // apart: the first keeps the name, and the other is left out and named in the log.
                const distinct = (
                    server: string,
                    tools: ReadonlyArray<AgentTool>
                ) =>
                    Effect.gen(function* () {
                        const kept = tools.filter((tool) => {
                            if (names.has(tool.name)) return false;

                            names.add(tool.name);

                            return true;
                        });

                        const left = tools.filter(
                            (tool) => !kept.includes(tool)
                        );

                        if (left.length > 0)
                            yield* Effect.logWarning(
                                "tools left out: each has the name of another tool",
                                {
                                    server,
                                    tools: left.map((tool) => tool.name),
                                }
                            );

                        return kept;
                    });

                const first = yield* Effect.forEach(
                    servers,
                    (server) =>
                        connect(server, (tools) =>
                            Effect.map(distinct(server.name, tools), (kept) => {
                                late = [...late, ...kept];
                            })
                        ).pipe(Effect.map((tools) => ({ server, tools }))),
                    { concurrency: "unbounded" }
                );

                // In the order of the config, so the same tool keeps the name at each start.
                const atStart = (yield* Effect.forEach(first, (found) =>
                    distinct(found.server.name, found.tools)
                )).flat();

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
