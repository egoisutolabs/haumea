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

                const first = yield* Effect.forEach(
                    servers,
                    (server) =>
                        connect(server, (tools) =>
                            Effect.sync(() => {
                                late = [...late, ...tools];
                            })
                        ),
                    { concurrency: "unbounded" }
                );

                const atStart = first.flat();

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
