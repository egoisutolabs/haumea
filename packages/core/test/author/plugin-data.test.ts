// A plugin has a place for its state: the service PluginData, with a private data directory and small JSON stores
// in it, and the Ticket of a call as a service. A command reads what a tool wrote, and no plugin reaches another
// plugin's directory.
import { Effect } from "effect";
import {
    mkdtempSync,
    readFileSync,
    readdirSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { PluginData, PluginDataError } from "../../src/plugin.ts";
import {
    callTool,
    loadPlugin,
    loadPluginSet,
    runCommand,
    runTicket,
    type Plugin,
    run,
} from "../../src/testing.ts";

const root = () => mkdtempSync(join(tmpdir(), "haumea-data-test-"));

const todo: Plugin = (haumea) =>
    haumea.plugin({
        name: "todo",
        tools: [
            haumea.tool({
                name: "todo_add",
                description: "Add a todo.",
                parameters: haumea.args({ text: "string" }),
                run: ({ text }) =>
                    Effect.gen(function* () {
                        const call = yield* haumea.ToolCall;
                        const ticket = yield* haumea.CurrentTicket;
                        const todos = (yield* haumea.PluginData).store("todos");

                        yield* todos.set(call.id, {
                            text,
                            ticket: ticket.id,
                            source: ticket.source,
                        });

                        return `Added: ${text}`;
                    }),
            }),
        ],
        commands: [
            haumea.command({
                name: "todos",
                description: "Show the todos.",
                run: () =>
                    Effect.gen(function* () {
                        const command = yield* haumea.CurrentCommand;
                        const todos = (yield* haumea.PluginData).store("todos");

                        yield* command.say(
                            `${(yield* todos.entries).length} in ${command.dataDir}`
                        );
                    }),
            }),
        ],
    });

it("keeps a store across loads, and gives a command the same directory", async () => {
    const dataRoot = root();
    const first = await run(loadPlugin(todo, { name: "todo", dataRoot }));

    expect(
        (await run(callTool(first, "todo_add", { text: "ship" }, "call-1")))
            .text
    ).toBe("Added: ship");

    // A second load is another process in a real setup: the command's.
    const second = await run(loadPlugin(todo, { name: "todo", dataRoot }));
    const directory = join(dataRoot, "todo");

    expect(await run(runCommand(second, "todos"))).toEqual([
        `1 in ${directory}`,
    ]);
    expect(
        JSON.parse(readFileSync(join(directory, "todos.json"), "utf8"))
    ).toEqual({
        "call-1": { text: "ship", ticket: "test-ticket", source: "test" },
    });
});

it("makes the directory and the store file for the owner only, and only when the plugin uses them", async () => {
    const dataRoot = root();

    const plugin = await run(
        loadPlugin(
            (haumea) =>
                haumea.plugin({
                    tools: [
                        haumea.tool({
                            name: "note_keep",
                            description: "Keep a note.",
                            parameters: haumea.args({}),
                            run: () =>
                                Effect.gen(function* () {
                                    const data = yield* haumea.PluginData;

                                    yield* data.store("notes").set("a", 1);

                                    return yield* data.dir;
                                }),
                        }),
                    ],
                }),
            { name: "keeper", dataRoot }
        )
    );

    expect(readdirSync(dataRoot)).toEqual([]);

    const directory = (await run(callTool(plugin, "note_keep", {}))).text;

    expect(directory).toBe(join(dataRoot, "keeper"));
    expect(statSync(directory).mode & 0o777).toBe(0o700);
    expect(statSync(join(directory, "notes.json")).mode & 0o777).toBe(0o600);
    // No half-written file is left next to the store.
    expect(readdirSync(directory)).toEqual(["notes.json"]);
});

/** A plugin whose one tool runs `work` with the plugin's data. */
const withData =
    <A>(
        name: string,
        work: (
            data: (typeof PluginData)["Service"]
        ) => Effect.Effect<A, PluginDataError>
    ): Plugin =>
    (haumea) =>
        haumea.plugin({
            name,
            tools: [
                haumea.tool({
                    name: `${name.replaceAll("-", "_")}_use`,
                    description: "Use the plugin's data.",
                    parameters: haumea.args({}),
                    changedNothing: ["PluginDataError"],
                    run: () =>
                        Effect.gen(function* () {
                            return JSON.stringify(
                                (yield* work(yield* haumea.PluginData)) ?? null
                            );
                        }),
                }),
            ],
        });

it("gives each plugin its own directory, and no store name leaves it", async () => {
    const dataRoot = root();

    const reader = (name: string) =>
        withData(name, (data) =>
            Effect.gen(function* () {
                yield* data.store("shared").set("owner", name);

                const outside = yield* data
                    .store("../other/shared")
                    .get("owner")
                    .pipe(
                        Effect.as("it answered"),
                        Effect.catch((error) => Effect.succeed(error.message))
                    );

                return { dir: yield* data.dir, outside };
            })
        );

    const plugins = await run(
        loadPluginSet([reader("one"), reader("two")], { name: "p", dataRoot })
    );

    const answers = [];

    for (const plugin of plugins)
        answers.push(
            JSON.parse(
                (await run(callTool(plugin, `${plugin.name}_use`, {}))).text
            )
        );

    expect(answers.map((answer) => answer.dir)).toEqual([
        join(dataRoot, "p"),
        join(dataRoot, "p-2"),
    ]);
    expect(answers[0].outside).toContain(
        'needs a name of lower case letters, digits, "-" and "_"'
    );
    expect(
        JSON.parse(readFileSync(join(dataRoot, "p", "shared.json"), "utf8"))
    ).toEqual({ owner: "one" });
    expect(
        JSON.parse(readFileSync(join(dataRoot, "p-2", "shared.json"), "utf8"))
    ).toEqual({ owner: "two" });
});

it("reads, replaces, deletes and lists JSON values, and says plainly what it cannot keep", async () => {
    const dataRoot = root();

    const use = <A>(
        work: (
            data: (typeof PluginData)["Service"]
        ) => Effect.Effect<A, PluginDataError>
    ) =>
        run(
            Effect.gen(function* () {
                const plugin = yield* loadPlugin(withData("kv", work), {
                    name: "kv",
                    dataRoot,
                });

                return yield* callTool(plugin, "kv_use", {});
            })
        );

    const listed = await use((data) =>
        Effect.gen(function* () {
            const store = data.store("kv");
            const missing = yield* store.get("missing");

            yield* store.set("a", { n: 1 });
            yield* store.set("b", ["x"]);
            yield* store.set("a", { n: 2 });

            const entries = yield* store.entries;
            const first = yield* store.delete("a");
            const second = yield* store.delete("a");

            return {
                missing: missing ?? "nothing",
                entries,
                deleted: [first, second],
                b: (yield* store.get("b")) ?? null,
            };
        })
    );

    expect(JSON.parse(listed.text)).toEqual({
        missing: "nothing",
        entries: [
            ["a", { n: 2 }],
            ["b", ["x"]],
        ],
        deleted: [true, false],
        b: ["x"],
    });

    // SAFETY: a JavaScript plugin can pass a value that is not JSON.
    const notJson = await use((data) =>
        data.store("kv").set("f", undefined as never)
    );

    // A failure of the store is a typed error of the tool: the agent reads its message.
    expect(notJson).toMatchObject({
        isError: true,
        data: { error: { tag: "PluginDataError" } },
    });
    expect(notJson.text).toContain('the value of "f" is not JSON');

    writeFileSync(join(dataRoot, "kv", "kv.json"), "{ half");
    expect((await use((data) => data.store("kv").get("b"))).text).toContain(
        "is not a JSON object"
    );
});

it("gives a temporary directory to a test that names none, and one directory to both processes of a restart", async () => {
    const plugin = await run(loadPlugin(todo));

    await run(callTool(plugin, "todo_add", { text: "x" }));
    expect((await run(runCommand(plugin, "todos")))[0]).toMatch(
        /^1 in .*haumea-plugin-data-/
    );

    // Without a named root, both processes of one Ticket still share one directory: a restart after the write
    // finds the todo that the first process stored, and the host does not add it again.
    const first = await run(
        runTicket({
            plugin: todo,
            policy: { tools: [{ tool: "todo_add", tier: "auto" }] },
            turns: [
                {
                    calls: [
                        { id: "a", tool: "todo_add", args: { text: "ship" } },
                    ],
                },
            ],
            stopAt: { callId: "a", at: "outcome" },
        })
    );

    const second = await run(
        first.restart({
            turns: [
                {
                    report: {
                        state: "blocked",
                        text: "I do not know whether the todo was added.",
                    },
                },
            ],
        })
    );

    // The second process reads the store that the first one wrote: one todo, added once.
    expect(second.calls).toHaveLength(1);
    expect((await run(runCommand(plugin, "todos")))[0]).toMatch(/^1 in /);
});

it("gives `run` the facts of the real Ticket", async () => {
    const dataRoot = root();

    await run(
        runTicket({
            plugin: todo,
            name: "todo",
            dataRoot,
            policy: { tools: [{ tool: "todo_add", tier: "auto" }] },
            turns: [
                {
                    calls: [
                        { id: "a", tool: "todo_add", args: { text: "ship" } },
                    ],
                },
                {
                    report: {
                        state: "ready",
                        text: "Added [1].",
                        evidence: [
                            {
                                call_id: "a",
                                claim: "added",
                                quote: "Added: ship",
                            },
                        ],
                    },
                },
            ],
        })
    );

    expect(
        JSON.parse(readFileSync(join(dataRoot, "todo", "todos.json"), "utf8"))
    ).toEqual({
        a: { text: "ship", ticket: "k-test-request", source: "test" },
    });
});
