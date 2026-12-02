// Owns the contract and load checks for named helper agents.
import { Schema } from "effect";

/** A helper's instructions and optional tool limits. Neither grants permission. */
export const PluginAgent = Schema.Struct({
    name: Schema.String.check(
        Schema.isPattern(/^[a-z0-9-]+(?![\s\S])/),
        Schema.isMaxLength(64)
    ),
    description: Schema.String.check(Schema.isMaxLength(1024)),
    prompt: Schema.String.check(Schema.isMaxLength(8000)),
    tools: Schema.optional(Schema.Array(Schema.String)),
});

/** A named helper that a plugin contributes to haumea_delegate. */
export type PluginAgent = typeof PluginAgent.Type;

/** Advertise helper names and descriptions without their instruction bodies. */
export const agentsText = (agents: ReadonlyArray<PluginAgent>): string =>
    agents.length === 0
        ? ""
        : `Named agents:\n${agents.map((agent) => `${agent.name}: ${agent.description.replace(/\s+/g, " ").trim()}`).join("\n")}`;
