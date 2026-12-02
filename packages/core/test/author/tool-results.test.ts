// Richer tool results: structured `data` next to the text, kept with the outcome, bounded and redacted; and a
// line of progress while the tool runs, in the live text of the Ticket only.
import { Effect } from "effect";
import { Prompt } from "effect/ai";
import { expect, it } from "vitest";
import { resultData } from "../../src/admin/result-data.ts";
import { Journal, MemoryJournal } from "../../src/agent/journal.ts";
import { liveTexts, toolProgress } from "../../src/agent/live-text.ts";
import { MAX_TOOL_DATA } from "../../src/plugins/tool.ts";
import {
    callTool,
    loadPlugin,
    runTicket,
    type Plugin,
    run as runEffect,
} from "../../src/testing.ts";

const rows = [
    { host: "web-1", ok: true },
    { host: "web-2", ok: false },
];

const plugin: Plugin = (haumea) =>
    haumea.plugin({
        name: "fleet",
        tools: [
            haumea.tool({
                name: "fleet_check",
                description: "Check the hosts.",
                parameters: haumea.args({ size: "integer?" }),
                run: ({ size }) =>
                    Effect.gen(function* () {
                        const call = yield* haumea.ToolCall;

                        yield* call.progress(
                            "1 of 2 hosts done, key s3cret-value"
                        );
                        yield* call.progress("2 of 2 hosts done");

                        return {
                            text: "1 of 2 hosts is healthy.",
                            data:
                                size === undefined
                                    ? { rows, key: "s3cret-value" }
                                    : "x".repeat(size),
                        };
                    }),
            }),
            haumea.tool({
                name: "fleet_odd",
                description: "Answer data that is not JSON.",
                parameters: haumea.args({}),
                // SAFETY: a plain JavaScript tool can answer anything.
                run: () =>
                    Effect.succeed({
                        text: "done",
                        data: { when: () => 1 } as never,
                    }),
            }),
        ],
    });

const load = () =>
    runEffect(loadPlugin(plugin, { secrets: { FLEET_KEY: "s3cret-value" } }));

it("keeps the data with the outcome, with the plugin's secrets replaced; the model reads the text only", async () => {
    const run = await runEffect(
        runTicket({
            plugin,
            secrets: { FLEET_KEY: "s3cret-value" },
            policy: { tools: [{ tool: "fleet_check", tier: "read" }] },
            turns: [
                { calls: [{ id: "a", tool: "fleet_check", args: {} }] },
                {
                    report: {
                        state: "ready",
                        text: "One host is down [1].",
                        evidence: [
                            {
                                call_id: "a",
                                claim: "checked",
                                quote: "1 of 2 hosts is healthy.",
                            },
                        ],
                    },
                },
            ],
        })
    );

    expect(run.journal.outcomes[0]?.output).toMatchObject({
        text: "1 of 2 hosts is healthy.",
        data: { rows, key: "[redacted:env:FLEET_KEY]" },
    });

    // A person who watches read each line while the call ran; no record keeps them.
    expect(run.progress).toEqual([
        "fleet_check: 1 of 2 hosts done, key [redacted:env:FLEET_KEY]",
        "fleet_check: 2 of 2 hosts done",
    ]);
    expect(JSON.stringify(run.journal)).not.toContain("hosts done");

    // The transcript is what the model reads: the text, and nothing of the data.
    expect(JSON.stringify(run.journal.transcript)).toContain(
        "1 of 2 hosts is healthy."
    );
    expect(JSON.stringify(run.journal.transcript)).not.toContain("web-1");
});

it("drops data over the limit or data that is not JSON, and keeps the text of the call that ran", async () => {
    const loaded = await load();

    const fits = await runEffect(
        callTool(loaded, "fleet_check", {
            size: MAX_TOOL_DATA - 2,
        })
    );

    const over = await runEffect(
        callTool(loaded, "fleet_check", {
            size: MAX_TOOL_DATA - 1,
        })
    );

    const odd = await runEffect(callTool(loaded, "fleet_odd", {}));

    expect(JSON.stringify(fits.data).length).toBe(MAX_TOOL_DATA);
    expect(over).toMatchObject({
        text: "1 of 2 hosts is healthy.",
        isError: false,
    });
    expect("data" in over).toBe(false);
    expect(odd).toMatchObject({ text: "done", isError: false });
    expect("data" in odd).toBe(false);
});

it("shows the newest progress line under the tool's name while the call runs, redacted, and drops it after", async () => {
    const loaded = await load();
    const texts = liveTexts();
    const progress = toolProgress({ texts, key: "ticket-1" }, "fleet_check");
    const shown: Array<string | undefined> = [];
    const tool = loaded.tools[0];

    if (tool === undefined) throw new Error("no tool");

    await Effect.runPromise(
        tool.run(
            {},
            {
                id: "c",
                progress: (text) => {
                    progress.show(text);
                    shown.push(texts.read("ticket-1"));
                },
            }
        )
    );

    expect(shown).toEqual([
        "fleet_check: 1 of 2 hosts done, key [redacted:env:FLEET_KEY]",
        "fleet_check: 2 of 2 hosts done",
    ]);

    progress.close();
    expect(texts.read("ticket-1")).toBeUndefined();

    // A call that nobody can watch takes progress lines and shows them nowhere.
    expect((await runEffect(callTool(loaded, "fleet_check", {}))).text).toBe(
        "1 of 2 hosts is healthy."
    );
});

it("bounds one progress line, and takes a value that is not a text as nothing", () => {
    const texts = liveTexts();
    const progress = toolProgress({ texts, key: "t" }, "slow");

    progress.show("x".repeat(2000));
    expect(texts.read("t")?.length).toBe("slow: ".length + 500);

    // SAFETY: a plain JavaScript tool can pass anything.
    progress.show(42 as never);
    expect(texts.read("t")?.length).toBe("slow: ".length + 500);
});

it("gives the dashboard the data of a Ticket's results by call id, and not another Ticket's", async () => {
    const result = (id: string): Prompt.Message =>
        Prompt.makeMessage("tool", {
            content: [
                Prompt.makePart("tool-result", {
                    id,
                    name: "fleet_check",
                    isFailure: false,
                    result: "ok",
                    providerExecuted: false,
                }),
            ],
        });

    const found = await Effect.runPromise(
        Effect.gen(function* () {
            const journal = yield* Journal;

            for (const [id, ticketId] of [
                ["mine", "k1"],
                ["plain", "k1"],
                ["theirs", "k2"],
            ] as const) {
                yield* journal.begin({
                    id,
                    ticketId,
                    tool: "fleet_check",
                    args: {},
                    replay: "safe",
                });
                const output = { text: "ok", isError: false, terminate: false };

                yield* journal.finish(
                    id,
                    id === "plain" ? output : { ...output, data: { rows } }
                );
            }

            return yield* resultData(journal, "k1", [
                result("mine"),
                result("plain"),
                result("theirs"),
            ]);
        }).pipe(Effect.provide(MemoryJournal))
    );

    expect(found).toEqual({ mine: { rows } });
});
