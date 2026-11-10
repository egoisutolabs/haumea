// The MCP server list of the configuration: a server reached over HTTP, or one started as a child process.
import { Schema } from "effect";

const ServerName = Schema.String.check(
    Schema.isPattern(/^[a-z][a-z0-9]{0,15}$/)
);

/** The MCP revisions that Effect's client speaks. The default is `2025-11-25`. */
const Protocol = Schema.optionalKey(
    Schema.Literals(["2025-11-25", "2026-07-28"])
);

/** An MCP server reached over HTTP. A header value `env:NAME` reads the environment variable NAME. */
const HttpServer = Schema.Struct({
    name: ServerName,
    url: Schema.String,
    protocol: Protocol,
    headers: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

/** An MCP server started as a child process. */
const StdioServer = Schema.Struct({
    name: ServerName,
    command: Schema.String,
    protocol: Protocol,
    args: Schema.optionalKey(Schema.Array(Schema.String)),
    env: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

/** The MCP server list file. */
export const McpServers = Schema.Array(Schema.Union([HttpServer, StdioServer]));

export type McpServers = typeof McpServers.Type;
