// Every kind of part a plugin gives runs with the short public context of its kind, and with none of the host's
// services: `Effect.context()` and the running fiber of each part hold only the `haumea/plugin/…` keys the docs
// name (015 section 1.1, 014 section 16.2). Each part is run on a direct call made with the host's services in the
// caller's context, and the parts a Ticket runs are run again inside a real Ticket.
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import { ticketNotes } from "../../src/plugins/notes.ts";
import {
    askModel,
    callTool,
    checkToolCall,
    guardToolCall,
    loadPlugin,
    notifyActivity,
    pollSource,
    postSource,
    readSkill,
    readStatus,
    renderPanel,
    run,
    runCommand,
    runTicket,
    sendSource,
    startPlugin,
} from "../../src/testing.ts";
import {
    asServing,
    probe,
    PUBLIC,
    record,
    RUNTIME,
    seen,
} from "../support/plugin/probe.ts";

/** What the part saw, which must be exactly the public keys of its kind. */
const sawOnly = (part: string, expected: ReadonlyArray<string>) => {
    expect(seen.get(part), `${part} did not run`).toBeDefined();
    expect(seen.get(part), part).toEqual([...expected].sort());
    expect(
        seen.get(part)?.filter((key) => RUNTIME.includes(key)),
        part
    ).toEqual([]);
};

describe("the context of each kind of part, on a direct call with the host's services in the caller's context", () => {
    it.effect(
        "the caller's context has the host's services: outside a plugin, the same probe sees them",
        () =>
            asServing(
                Effect.gen(function* () {
                    seen.clear();
                    yield* record("caller");

                    expect(seen.get("caller")).toEqual([...RUNTIME].sort());
                })
            )
    );

    it.effect("a tool's run, its finalizer and reconcile", () =>
        asServing(
            Effect.gen(function* () {
                seen.clear();

                const plugin = yield* loadPlugin(probe);

                expect((yield* callTool(plugin, "probe_read", {})).text).toBe(
                    "probed"
                );

                const write = plugin.tools.find(
                    (tool) => tool.name === "probe_write"
                );

                expect(yield* write!.reconcile!({}, { id: "cut" })).toBe(
                    "done"
                );

                sawOnly("tool", PUBLIC.tool);
                sawOnly("tool.finalizer", PUBLIC.tool);
                sawOnly("reconcile", PUBLIC.tool);
            })
        )
    );

    it.effect("each hook", () =>
        asServing(
            Effect.gen(function* () {
                seen.clear();

                const plugin = yield* loadPlugin(probe);

                const call = {
                    ticket: { id: "t1", title: "A Ticket" },
                    call: { id: "c1", tool: "probe_read", args: {} },
                    tier: "read" as const,
                };

                expect(yield* checkToolCall(plugin, call)).toBeUndefined();
                yield* guardToolCall(plugin, {
                    tool: "probe_read",
                    args: {},
                    policy: { tools: [{ tool: "probe_read", tier: "read" }] },
                });
                yield* notifyActivity(plugin, {
                    id: "e1",
                    at: 1,
                    kind: "opened",
                    state: "open",
                    title: "A Ticket",
                    text: "",
                });

                sawOnly("hook.toolCall", PUBLIC.ticket);
                sawOnly("hook.toolResult", PUBLIC.ticket);
                sawOnly("hook.activity", PUBLIC.plain);
            })
        )
    );

    it.effect(
        "a command, a model's generate, notes, status, a panel's render and a skill's text",
        () =>
            asServing(
                Effect.gen(function* () {
                    seen.clear();

                    const plugin = yield* loadPlugin(probe);

                    yield* runCommand(plugin, "probe");
                    expect(
                        (yield* askModel(plugin, "probe", { messages: [] }))
                            .text
                    ).toBe("probed");
                    expect(
                        (yield* ticketNotes([plugin], {
                            id: "t1",
                            title: "A Ticket",
                            source: "test",
                        }))[0]?.notes
                    ).toContain("The probe's notes.");
                    yield* readStatus(plugin);
                    yield* renderPanel(plugin, "probe");
                    expect(yield* readSkill(plugin, "probe")).toBe(
                        "The probe's skill."
                    );

                    sawOnly("command", PUBLIC.command);
                    sawOnly("model", PUBLIC.plain);
                    sawOnly("notes", PUBLIC.ticket);
                    sawOnly("status", PUBLIC.plain);
                    sawOnly("panel", PUBLIC.plain);
                    sawOnly("skill", PUBLIC.plain);
                })
            )
    );

    it.effect("the Layer, start and the finalizer of the plugin's scope", () =>
        asServing(
            Effect.gen(function* () {
                seen.clear();

                const plugin = yield* loadPlugin(probe);

                yield* Effect.scoped(startPlugin(plugin));

                sawOnly("layer", PUBLIC.plain);
                sawOnly("start", PUBLIC.plain);
                sawOnly("start.finalizer", PUBLIC.plain);
            })
        )
    );

    it.effect(
        "a simple Source's verify, receive, send and poll.run, which get no Inbox",
        () =>
            asServing(
                Effect.gen(function* () {
                    seen.clear();

                    const plugin = yield* loadPlugin(probe);
                    const [hook, poll] = plugin.sources;

                    expect(
                        (yield* postSource(hook!, {}, { text: "hi" })).status
                    ).toBe(202);
                    yield* sendSource(
                        hook!,
                        {},
                        {
                            id: "o1",
                            channel: { source: "test", address: "t1" },
                            text: "hello",
                            purpose: "result",
                        }
                    );
                    yield* pollSource(poll!, {});

                    sawOnly("source.verify", PUBLIC.plain);
                    sawOnly("source.receive", PUBLIC.plain);
                    sawOnly("source.send", PUBLIC.plain);
                    sawOnly("source.poll", PUBLIC.plain);
                })
            )
    );
});

describe("the context of each part that a Ticket runs, inside a real Ticket where the Engine and the Store run", () => {
    it("the Layer, start, a tool's run and finalizer, the hooks, the notes and a skill's text", async () => {
        seen.clear();

        const ran = await run(
            runTicket({
                plugin: probe,
                policy: { tools: [{ tool: "probe_*", tier: "read" }] },
                turns: [
                    {
                        calls: [
                            { id: "read", tool: "probe_read", args: {} },
                            {
                                id: "skill",
                                tool: "haumea_skill",
                                args: { name: "probe" },
                            },
                        ],
                    },
                    { report: { state: "blocked", text: "Done." } },
                ],
            })
        );

        expect(ran.calls.find((call) => call.id === "read")?.output?.text).toBe(
            "probed"
        );

        for (const part of ["layer", "start", "start.finalizer"])
            sawOnly(part, PUBLIC.plain);

        sawOnly("tool", PUBLIC.tool);
        sawOnly("tool.finalizer", PUBLIC.tool);
        sawOnly("hook.toolCall", PUBLIC.ticket);
        sawOnly("hook.toolResult", PUBLIC.ticket);
        sawOnly("notes", PUBLIC.ticket);
        sawOnly("skill", PUBLIC.plain);
    });

    it("reconcile, when a restart of the Ticket reads a cut write", async () => {
        seen.clear();

        const first = await run(
            runTicket({
                plugin: probe,
                policy: { tools: [{ tool: "probe_*", tier: "auto" }] },
                turns: [
                    { calls: [{ id: "cut", tool: "probe_write", args: {} }] },
                ],
                stopAt: { callId: "cut", at: "outcome" },
            })
        );

        await run(
            first.restart({
                turns: [{ report: { state: "blocked", text: "Checked." } }],
            })
        );

        sawOnly("reconcile", PUBLIC.tool);
    });
});
