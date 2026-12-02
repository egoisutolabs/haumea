// A closed catalog of the host's tools. Registration owns both construction and execution rules, including
// names of tools that a particular session cannot use (recovery must still recognize their earlier calls).
import type { AgentTool } from "../../agent/tool.ts";

/** Short writes use the owner's transaction. Reads and tools that fence their own work run directly. */
export type HostExecution = "transaction" | "direct";

/** A family of host tools: how each one runs, and how to build them for a session. */
export interface HostToolGroup<C> {
    readonly execution: Readonly<Record<string, HostExecution>>;
    /** A group may omit tools, such as Lessons for work that no person asked for. */
    readonly build: (context: C) => ReadonlyArray<AgentTool>;
}

/** What the guards, recovery and evidence read of the host tools: their names and how each one runs. */
export interface HostToolRules {
    readonly names: ReadonlySet<string>;
    readonly execution: (name: string) => HostExecution | undefined;
}

/** Every host tool: the rules, and the tools of one session. */
export interface HostToolCatalog<C> extends HostToolRules {
    readonly build: (context: C) => ReadonlyArray<AgentTool>;
}

/** Register host implementations, never a tool server's own annotations. Conflicting names are a wiring error. */
export const hostToolCatalog = <C>(
    groups: ReadonlyArray<HostToolGroup<C>>
): HostToolCatalog<C> => {
    const execution = new Map<string, HostExecution>();

    for (const group of groups)
        for (const [name, mode] of Object.entries(group.execution)) {
            if (execution.has(name))
                throw new Error(`Two host tools are registered as ${name}.`);

            execution.set(name, mode);
        }

    return {
        names: new Set(execution.keys()),
        execution: (name) => execution.get(name),
        build: (context) => {
            const tools: Array<AgentTool> = [];
            const seen = new Set<string>();

            for (const group of groups)
                for (const tool of group.build(context)) {
                    if (!Object.hasOwn(group.execution, tool.name))
                        throw new Error(
                            `Host tool ${tool.name} has no execution rule in its group.`
                        );

                    if (seen.has(tool.name))
                        throw new Error(
                            `Two host tools were built as ${tool.name}.`
                        );

                    seen.add(tool.name);
                    tools.push(tool);
                }

            return tools;
        },
    };
};
