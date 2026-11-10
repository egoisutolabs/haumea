// The "connected systems" text: which systems a model can reach through the tools it has.
import type { AgentTool } from "../agent/tool.ts";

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
