// The connection to one MCP server: its transport, the environment of a server that is a child process, the
// tools it lists, and the tries to reach a server that is down.
import { Context, Duration, Effect, Result, Schedule } from "effect";
import { McpClient, McpProtocol } from "effect/ai";
import { ChildProcess } from "effect/process";
import type { AgentTool } from "../../agent/tool.ts";
import { HealthBoard } from "../../core/health.ts";
import { connection, RECONNECT_AFTER } from "../connection.ts";
import type { McpServers } from "./servers.ts";
import { broken, type Link, type ServerRedactor, toAgentTool } from "./tool.ts";

// The environment of a tool server that is a child process: what it inherits, and the `env` of its config over it.
// An `env:NAME` value of the config is filled when the config is read (`app/config/env.ts`), where a variable that
// is not set stops the start; here every value is already the text to use.

/**
 * The variables of haumea's own environment that a tool server started as a child gets: what a program needs to
 * run and to reach the network. Nothing else, so haumea's secrets (the model key, the Sources' tokens and webhook
 * secrets) do not go to every tool server. A server gets a secret only when the config's `env` names it.
 */
export const INHERITED_ENV: ReadonlyArray<string> = [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TZ",
    "TMPDIR",
    "TMP",
    "TEMP",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "no_proxy",
];

/** The environment of a child tool server: the inherited basics, then the config's `env` over them. */
export const childEnv = (
    own: Readonly<Record<string, string | undefined>>,
    configured: Readonly<Record<string, string>>
) => ({
    ...Object.fromEntries(
        INHERITED_ENV.flatMap((name) => {
            const value = own[name];

            return value === undefined ? [] : [[name, value]];
        })
    ),
    ...configured,
});

// The transport, the listing and the tries.

/** The board name of a tool server's connection. */
export const toolServerBoardName = (server: string): string =>
    `tools: ${server}`;

/** The waits after a failed try to connect, and between the tries to reach a server that was down at the start. */
export const ToolServerWaits = Context.Reference<{
    readonly reconnectAfter: Duration.Duration;
    readonly lateEvery: Duration.Duration;
}>("haumea/ToolServerWaits", {
    defaultValue: () => ({
        reconnectAfter: RECONNECT_AFTER,
        lateEvery: Duration.seconds(30),
    }),
});

const protocolOf = (server: McpServers[number]) =>
    server.protocol === "2026-07-28"
        ? McpProtocol.v2026_07_28
        : McpProtocol.v2025_11_25;

const transportFor = (server: McpServers[number]) =>
    "url" in server
        ? McpClient.http({
              url: server.url,
              protocol: protocolOf(server),
              headers: server.headers ?? {},
          })
        : McpClient.stdio({
              command: ChildProcess.make(
                  server.command,
                  [...(server.args ?? [])],
                  {
                      env: childEnv(process.env, server.env ?? {}),
                      extendEnv: false,
                  }
              ),
              protocol: protocolOf(server),
          });

const opened = (server: McpServers[number]) =>
    Effect.gen(function* () {
        const transport = yield* transportFor(server);

        return yield* McpClient.make({ name: "haumea", version: "0.1.0" }).pipe(
            Effect.provideService(McpClient.Transport, transport)
        );
    });

/** What the board says of a server that has not connected yet. */
const MISSING =
    "not connected since the start, so its tools are missing until it connects";

/**
 * The tools of one server. When it does not connect, the answer is no tools, and a loop keeps trying: the tools it
 * lists later go to `later`. What the server says (a tool's texts, why it did not connect) passes `redact`
 * before it reaches the health board, the log or a model.
 */
export const connect = (
    server: McpServers[number],
    later: (tools: ReadonlyArray<AgentTool>) => Effect.Effect<void>,
    redact: ServerRedactor = (text) => text
) =>
    Effect.gen(function* () {
        const board = yield* HealthBoard;
        const waits = yield* ToolServerWaits;
        const name = toolServerBoardName(server.name);

        let everConnected = false;

        const link: Link = yield* connection({
            server: server.name,
            open: opened(server),
            broken,
            reason: (error) => redact(error.message),
            retryAfter: waits.reconnectAfter,
            // Until the server connected one time, the board says what that means: its tools are not there.
            report: (state, detail) => {
                if (state === "ok") everConnected = true;

                return board.report(
                    name,
                    state,
                    everConnected ? detail : `${MISSING}: ${detail}`
                );
            },
        });

        const listed = link
            .use((client) => client.listTools())
            .pipe(
                Effect.map((found) =>
                    found.map((descriptor) =>
                        toAgentTool(server.name, link, descriptor, redact)
                    )
                )
            );

        const tools = yield* Effect.result(listed);

        if (Result.isSuccess(tools)) {
            yield* Effect.logInfo("mcp server connected", {
                server: server.name,
                tools: tools.success.length,
            });

            return tools.success;
        }

        yield* Effect.logError("mcp server did not connect", {
            server: server.name,
            error: redact(tools.failure.message).slice(0, 500),
        });

        // The server may come up later: its tools join the list then, without a restart.
        yield* Effect.sleep(waits.lateEvery).pipe(
            Effect.andThen(listed),
            Effect.retry(Schedule.spaced(waits.lateEvery)),
            Effect.tap((found) =>
                later(found).pipe(
                    Effect.andThen(
                        Effect.logInfo("mcp server connected late", {
                            server: server.name,
                            tools: found.map((tool) => tool.name),
                        })
                    )
                )
            ),
            Effect.forkScoped
        );

        return [];
    });
