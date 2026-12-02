// Tests of the Toolbox against a real MCP server, started as a child process: the tools it lists, what a call
// answers, what the child gets of haumea's environment, and what happens when the server ends or never starts.
import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Schedule } from "effect";
import { FetchHttpClient } from "effect/http";
import { textOutput, type AgentTool } from "../src/agent/tool.ts";
import { HealthBoard } from "../src/core/health.ts";
import { Toolbox, ToolServerWaits, type McpServers } from "../src/tools/mcp.ts";

const SERVER = fileURLToPath(
    new URL("./support/mcp-server.mjs", import.meta.url)
);

const builds: McpServers[number] = {
    name: "builds",
    command: process.execPath,
    args: [SERVER],
    env: { BUILDS_TOKEN: "for-this-server" },
};

/** The Toolbox on real child processes. They run until the test's scope closes. */
const toolbox = (servers: McpServers, own: ReadonlyArray<AgentTool> = []) =>
    Effect.gen(function* () {
        const context = yield* Layer.build(
            Toolbox.layer(servers, own).pipe(
                Layer.provide(
                    Layer.succeed(ToolServerWaits, {
                        reconnectAfter: Duration.millis(50),
                        lateEvery: Duration.millis(100),
                    })
                ),
                Layer.provideMerge(HealthBoard.layer),
                Layer.provide(
                    Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer)
                )
            )
        );

        const box = yield* Toolbox.pipe(Effect.provideContext(context));
        const { tools } = box;
        const board = yield* HealthBoard.pipe(Effect.provideContext(context));

        const run = (name: string, args: Record<string, string> = {}) => {
            const tool = tools.find((candidate) => candidate.name === name);

            return tool === undefined
                ? Effect.die(`no tool ${name}`)
                : tool.run(args, { id: "c1" });
        };

        return { tools, board, run, box };
    });

describe("the Toolbox on a real MCP server", () => {
    it.live(
        "leaves out a tool whose name another tool has, so no two tools answer to one name",
        () =>
            Effect.gen(function* () {
                // Two servers of one name list the same tools: each name is kept one time.
                const { tools } = yield* toolbox([builds, builds]);

                expect(tools.map((tool) => tool.name)).toEqual([
                    "builds_echo",
                    "builds_env",
                    "builds_fail",
                    "builds_exit",
                ]);
            })
    );

    it.live(
        "leaves out every tool of a server whose names would be haumea's own, such as a server named haumea",
        () =>
            Effect.gen(function* () {
                // `haumea_echo` would run as a host tool, outside the tool guard and the Journal.
                const { tools } = yield* toolbox([
                    { ...builds, name: "haumea" },
                ]);

                expect(tools).toEqual([]);
            })
    );

    it.live(
        "keeps a plugin's tool under its name, and leaves out a server's tool of the same name",
        () =>
            Effect.gen(function* () {
                const own: AgentTool = {
                    name: "builds_echo",
                    description: "The plugin's echo.",
                    parameters: { type: "object" },
                    readOnlyHint: true,
                    run: () => Effect.succeed(textOutput("from the plugin")),
                };

                const { tools, run } = yield* toolbox([builds], [own]);

                expect(tools.map((tool) => tool.name)).toEqual([
                    "builds_echo",
                    "builds_env",
                    "builds_fail",
                    "builds_exit",
                ]);
                expect((yield* run("builds_echo")).text).toBe(
                    "from the plugin"
                );
            })
    );

    it.live(
        "lists the server's tools under its name, and answers a call and a tool error",
        () =>
            Effect.gen(function* () {
                const { tools, board, run } = yield* toolbox([builds]);

                expect(tools.map((tool) => tool.name)).toEqual([
                    "builds_echo",
                    "builds_env",
                    "builds_fail",
                    "builds_exit",
                ]);
                expect(tools[0]?.readOnlyHint).toBe(true);
                expect(tools[1]?.readOnlyHint).toBe(false);

                expect(
                    yield* run("builds_echo", { text: "hello" })
                ).toMatchObject({ text: "hello", isError: false });
                expect(yield* run("builds_fail")).toMatchObject({
                    text: "no such job",
                    isError: true,
                });
                expect((yield* board.all)["tools: builds"]?.state).toBe("ok");
            })
    );

    it.live(
        "gives the server the variables its config names, and none of haumea's own secrets",
        () =>
            Effect.gen(function* () {
                process.env["HAUMEA_TEST_MODEL_KEY"] = "sk-model";

                const { run } = yield* toolbox([builds]);

                expect(
                    yield* run("builds_env", { name: "BUILDS_TOKEN" })
                ).toMatchObject({ text: "for-this-server" });
                expect(
                    yield* run("builds_env", { name: "HAUMEA_TEST_MODEL_KEY" })
                ).toMatchObject({ text: "(not set)" });
                // What a program needs to run is there.
                expect(
                    (yield* run("builds_env", { name: "PATH" })).text
                ).not.toBe("(not set)");
            }).pipe(
                Effect.ensuring(
                    Effect.sync(() => {
                        delete process.env["HAUMEA_TEST_MODEL_KEY"];
                    })
                )
            )
    );

    it.live(
        "a server that ends fails the call that was running, and the next call starts it again",
        () =>
            Effect.gen(function* () {
                const { board, run } = yield* toolbox([builds]);

                const cut = yield* run("builds_exit");

                // The server may have done the work before it ended: the outcome is unknown, and says so.
                expect(cut).toMatchObject({
                    isError: true,
                    unknownOutcome: true,
                });
                expect(cut.text).toContain("Its effect is unknown");
                expect((yield* board.all)["tools: builds"]?.state).toBe(
                    "degraded"
                );

                expect(
                    yield* run("builds_echo", { text: "back" })
                ).toMatchObject({ text: "back", isError: false });
                expect((yield* board.all)["tools: builds"]?.state).toBe("ok");
            })
    );

    it.live(
        "a server that does not start leaves the others working, and the board names it",
        () =>
            Effect.gen(function* () {
                const { tools, board } = yield* toolbox([
                    { name: "jira", command: "/nonexistent/jira-server" },
                    builds,
                ]);

                expect(tools.map((tool) => tool.name)).toContain("builds_echo");
                expect(
                    tools.some((tool) => tool.name.startsWith("jira_"))
                ).toBe(false);
                expect((yield* board.all)["tools: jira"]).toMatchObject({
                    state: "degraded",
                });
                expect((yield* board.all)["tools: jira"]?.detail).toContain(
                    "so its tools are missing until it connects"
                );
            })
    );

    it.live(
        "a server that comes up after the start adds its tools, with no restart",
        () =>
            Effect.gen(function* () {
                const dir = mkdtempSync(join(tmpdir(), "haumea-late-"));
                const script = join(dir, "server.mjs");

                // The server's program is not there yet, so it cannot start.
                const { box, board } = yield* toolbox([
                    { name: "late", command: process.execPath, args: [script] },
                ]);

                expect(box.tools).toEqual([]);
                expect((yield* board.all)["tools: late"]?.state).toBe(
                    "degraded"
                );

                copyFileSync(SERVER, script);

                const names = yield* Effect.sync(() =>
                    box.tools.map((tool) => tool.name)
                ).pipe(
                    Effect.repeat({
                        until: (found) => found.length > 0,
                        schedule: Schedule.spaced("50 millis"),
                    }),
                    Effect.timeout("10 seconds")
                );

                expect(names).toContain("late_echo");
                expect((yield* board.all)["tools: late"]?.state).toBe("ok");

                const echo = box.tools.find(
                    (tool) => tool.name === "late_echo"
                );

                expect(
                    yield* (
                        echo?.run({ text: "here" }, { id: "c1" }) ??
                            Effect.die("no tool")
                    )
                ).toMatchObject({ text: "here" });
            })
    );
});
