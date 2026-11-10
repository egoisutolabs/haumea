// `haumea mcp`: the tool servers of the config. A server gives haumea tools; the Policy's tool rules say which of
// them it may call.
import { Schema } from "effect";
import { McpServers } from "@haumea/core/tools/mcp-servers.ts";
import {
    pairs,
    parse,
    paths,
    Problem,
    setupOf,
    type Context,
} from "./context.ts";
import { listAt, writeSetup, type Fields } from "./setup-file.ts";

const USAGE = [
    "Usage:",
    "  haumea mcp add <name> <url> [--header Name=value]...",
    "  haumea mcp add <name> [--env NAME=value]... -- <command> [args]...",
    "  haumea mcp list",
    "  haumea mcp remove <name>",
    "A value `env:NAME` reads the secret NAME (`haumea secret set NAME`).",
].join("\n");

/** The server a command line describes: a URL with headers, or a command with its environment. */
export const serverOf = (words: ReadonlyArray<string>): Fields => {
    const { options, rest, after } = parse(words);
    const [name, url] = rest;

    if (name === undefined || (url === undefined) === (after.length === 0))
        throw new Problem(USAGE);

    const [command, ...args] = after;
    const headers = pairs(options.get("header") ?? []);
    const env = pairs(options.get("env") ?? []);

    const parts = new Map<string, Schema.Json>([["name", name]]);

    if (command === undefined) {
        parts.set("url", url ?? "");

        if (Object.keys(headers).length > 0) parts.set("headers", headers);
    } else {
        parts.set("command", command);

        if (args.length > 0) parts.set("args", args);

        if (Object.keys(env).length > 0) parts.set("env", env);
    }

    const server = Object.fromEntries(parts);

    try {
        Schema.decodeUnknownSync(McpServers)([server]);
    } catch (error) {
        throw new Problem(`Not a valid tool server: ${String(error)}`);
    }

    return server;
};

const describe = (server: Fields) =>
    `${String(server["name"]).padEnd(16)} ${String(server["url"] ?? [server["command"], ...listOf(server["args"])].join(" "))}`;

const listOf = (value: Schema.Json | undefined): ReadonlyArray<Schema.Json> =>
    Array.isArray(value) ? value : [];

export const mcp = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const setup = setupOf(context);
    const servers = listAt(setup, "mcp");
    const [verb, ...rest] = words;
    const others = servers.filter((server) => server["name"] !== rest[0]);

    const save = (next: ReadonlyArray<Fields>) =>
        writeSetup(paths(context).config, { ...setup, mcp: [...next] });

    if (verb === "list")
        return context.say(
            servers.length === 0
                ? "No tool server. Add one with `haumea mcp add`."
                : servers.map(describe).join("\n")
        );

    if (verb === "add") {
        const server = serverOf(rest);

        save([...others, server]);

        return context.say(
            `Added the tool server ${rest[0]}. A haumea that runs sees it after its next start. haumea may call none of its tools yet: \`haumea doctor\` lists them, and \`haumea policy tool '${rest[0]}_get_*' read\` lets it call some.`
        );
    }

    if (verb === "remove" && others.length < servers.length) {
        save(others);

        return context.say(`Removed the tool server ${rest[0]}.`);
    }

    throw new Problem(
        verb === "remove" ? `No tool server ${rest[0] ?? ""}.` : USAGE
    );
};
