// The MCP server list of the configuration: a server reached over HTTP, or one started as a child process.
import { Schema } from "effect";

const ServerName = Schema.String.check(
    Schema.isPattern(/^[a-z][a-z0-9]{0,15}$/)
).annotate({
    description:
        "The server's name: lower-case letters and digits. Each of its tools is named <name>_<tool>.",
});

/** The MCP revisions that Effect's client speaks. The default is `2025-11-25`. */
const Protocol = Schema.optionalKey(
    Schema.Literals(["2025-11-25", "2026-07-28"]).annotate({
        description:
            "The MCP revision the server speaks. The default is 2025-11-25.",
    })
);

/** An MCP server reached over HTTP. A header value `env:NAME` reads the environment variable NAME. */
const HttpServer = Schema.Struct({
    name: ServerName,
    url: Schema.String.annotate({
        description: "The address of a server reached over HTTP.",
    }),
    protocol: Protocol,
    headers: Schema.optionalKey(
        Schema.Record(Schema.String, Schema.String).annotate({
            description:
                "Headers sent with each request. A value env:NAME reads the secret NAME.",
        })
    ),
});

/** An MCP server started as a child process. */
const StdioServer = Schema.Struct({
    name: ServerName,
    command: Schema.String.annotate({
        description: "The program haumea starts as a child process.",
    }),
    protocol: Protocol,
    args: Schema.optionalKey(
        Schema.Array(Schema.String).annotate({
            description: "The arguments of the command.",
        })
    ),
    env: Schema.optionalKey(
        Schema.Record(Schema.String, Schema.String).annotate({
            description:
                "Environment variables of the child process. A value env:NAME reads the secret NAME.",
        })
    ),
});

/** The MCP server list file. */
export const McpServers = Schema.Array(Schema.Union([HttpServer, StdioServer]));

export type McpServers = typeof McpServers.Type;
