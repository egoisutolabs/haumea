// A small MCP server on stdio, for the Toolbox tests: newline-delimited JSON-RPC, three tools.
// `echo` answers its text, `env` answers one variable of this process, `fail` answers a tool error, and `exit`
// ends the process without an answer, as a server that crashes does.
import { createInterface } from "node:readline";

const tools = [
    {
        name: "echo",
        description: "Answers the text.",
        inputSchema: {
            type: "object",
            properties: { text: { type: "string" } },
        },
        annotations: { readOnlyHint: true },
    },
    {
        name: "env",
        description: "Answers one environment variable of the server.",
        inputSchema: {
            type: "object",
            properties: { name: { type: "string" } },
        },
    },
    {
        name: "fail",
        description: "Answers a tool error.",
        inputSchema: { type: "object", properties: {} },
    },
    {
        name: "exit",
        description: "Ends the server.",
        inputSchema: { type: "object", properties: {} },
    },
];

const text = (value, isError = false) => ({
    content: [{ type: "text", text: value }],
    isError,
});

const call = (name, args) => {
    if (name === "echo") return text(String(args.text ?? ""));

    if (name === "env")
        return text(process.env[String(args.name)] ?? "(not set)");

    if (name === "fail") return text("no such job", true);

    return process.exit(0);
};

const answer = (id, result) =>
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);

createInterface({ input: process.stdin }).on("line", (line) => {
    const message = JSON.parse(line);

    // A notification has no id and gets no answer.
    if (message.id === undefined) return;

    if (message.method === "initialize")
        answer(message.id, {
            protocolVersion: message.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "test-server", version: "1.0.0" },
        });
    else if (message.method === "tools/list") answer(message.id, { tools });
    else if (message.method === "tools/call")
        answer(
            message.id,
            call(message.params.name, message.params.arguments ?? {})
        );
    else answer(message.id, {});
});
