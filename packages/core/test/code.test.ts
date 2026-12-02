// Tests of `haumea_code` (pi's code mode): a script's inner calls take the normal path (Policy, Journal), its result
// cites them as evidence, a cut script leaves its inner calls interrupted, and the limits hold.
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Queue, Ref, type Schema } from "effect";
import { Prompt, type Response } from "effect/ai";
import { type ToolArgs, bounded } from "../src/agent/tool.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { INTERRUPTED } from "../src/executor/agent.ts";
import { MANDATE_GONE } from "../src/executor/guard.ts";
import { formatScriptResult } from "../src/executor/code/tool.ts";
import { scriptDeclarations } from "../src/executor/code/sandbox.ts";
import { agentHarness } from "./support/agent.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [
        { tool: "datadog_*", tier: "read" },
        { tool: "jira_create_issue", tier: "auto" },
        { tool: "jira_delete_issue", tier: "deny" },
    ],
};

const tools = [
    {
        name: "datadog_search_logs",
        readOnly: true,
        answer: (args: ToolArgs) =>
            JSON.stringify([
                {
                    host: "a",
                    errors: args["query"] === "service:checkout" ? 3 : 0,
                },
                { host: "b", errors: 0 },
            ]),
    },
    { name: "jira_create_issue", readOnly: false },
    { name: "jira_delete_issue", readOnly: false },
];

const ticket: Ticket = {
    id: "k-1",
    title: "Checkout errors",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "Find the hosts with errors",
    },
    originTriggerId: "t1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
};

const input = {
    id: "t1",
    text: "which hosts have errors?",
    from: "alice",
    human: true,
};

const call = (
    id: string,
    name: string,
    params: Record<string, Schema.Json>
): Response.PartEncoded => ({
    type: "tool-call",
    id,
    name,
    params,
    providerExecuted: false,
});

const code = (id: string, source: string) =>
    call(id, "haumea_code", { code: source });

const ready = (id: string, text: string, evidence: ReadonlyArray<string>) =>
    call(id, "haumea_report", {
        state: "ready",
        text,
        evidence: evidence.map((callId) => ({
            call_id: callId,
            claim: text,
            quote: '"host":"a","errors":3',
        })),
    });

/** The text the model got back for the tool call `id` in the given prompt. */
const resultOf = (prompt: Prompt.Prompt, id: string): string => {
    const text = JSON.stringify(prompt);
    const start = text.indexOf(`[call ${id}]`);

    return start < 0 ? "" : text.slice(start, start + 2000);
};

describe("haumea_code", () => {
    it.live(
        "runs a script whose inner calls go through the Policy and the Journal, and takes an inner call as ready evidence",
        () =>
            Effect.gen(function* () {
                const { executor, journal, reports, runs, prompts } =
                    yield* agentHarness(
                        [
                            [
                                code(
                                    "c1",
                                    `const logs = JSON.parse(await tools.datadog_search_logs({ query: "service:checkout" }));
const bad = logs.filter((row) => row.errors > 0).map((row) => row.host);
console.log("checked", logs.length, "hosts");
try { await tools.jira_delete_issue({ key: "OPS-1" }); } catch (error) { text("delete refused: " + error.message); }
return bad;`
                                ),
                            ],
                            [ready("c2", "Host a has errors.", ["k-1/c1:1"])],
                        ],
                        { policy, tools }
                    );

                yield* executor.start(ticket, [input]);

                const report = yield* Queue.take(reports);

                expect(report.report.state).toBe("ready");

                // Only the allowed call ran; the denied one never reached the tool.
                expect((yield* Ref.get(runs)).map(([name]) => name)).toEqual([
                    "datadog_search_logs",
                ]);

                // The inner call has its intent and outcome, with the script's call id: evidence for ready.
                expect(yield* journal.intent("k-1", "k-1/c1:1")).toMatchObject({
                    ticketId: "k-1",
                    tool: "datadog_search_logs",
                    replay: "safe",
                });
                expect(
                    (yield* journal.outcome("k-1", "k-1/c1:1"))?.isError
                ).toBe(false);

                const seen = resultOf((yield* Ref.get(prompts))[1]!, "c1");

                expect(seen).toContain("Script completed");
                expect(seen).toContain('return: [\\"a\\"]');
                expect(seen).toContain(
                    "delete refused: The Policy denies jira_delete_issue"
                );
                expect(seen).toContain(
                    "[call k-1/c1:1] datadog_search_logs: ok"
                );
                expect(seen).toContain(
                    "[call k-1/c1:2] jira_delete_issue: error"
                );
            })
    );

    it.live(
        "refuses a script that calls a host tool, exceeds its call limit, or does not parse",
        () =>
            Effect.gen(function* () {
                const { executor, reports, prompts, runs } =
                    yield* agentHarness(
                        [
                            [
                                code(
                                    "c1",
                                    `return await tools.haumea_report({ state: "ready", text: "x" });`
                                ),
                            ],
                            [
                                code(
                                    "c2",
                                    `for (let i = 0; i < 3; i++) await tools.datadog_search_logs({ query: "q" + i });
return "done";`
                                ),
                            ],
                            [code("c3", `// @options: {"nope": 1}\nreturn 1;`)],
                            [ready("c4", "Nothing to do.", [])],
                        ],
                        {
                            policy,
                            tools,
                            code: {
                                timeoutSeconds: 30,
                                maxTimeoutSeconds: 60,
                                maxCalls: 2,
                                maxOutputChars: 4000,
                            },
                        }
                    );

                yield* executor.start(ticket, [input]);
                yield* Queue.take(reports);

                const seen = yield* Ref.get(prompts);

                expect(resultOf(seen[1]!, "c1")).toContain("Script failed");
                expect(resultOf(seen[1]!, "c1")).toContain("haumea_report");
                expect(resultOf(seen[2]!, "c2")).toContain(
                    "more than 2 tool calls"
                );
                expect((yield* Ref.get(runs)).length).toBe(2);
                expect(resultOf(seen[3]!, "c3")).toContain(
                    "The script cannot run"
                );
            })
    );

    it.live(
        "a script that ends with a write in flight lists that call as cancelled under its id, and the Ticket keeps it as unknown",
        () =>
            Effect.gen(function* () {
                const { executor, journal, reports, prompts, requests } =
                    yield* agentHarness(
                        [
                            [
                                code(
                                    "c1",
                                    `// @options: {"timeout_ms": 300}
await tools.jira_create_issue({ summary: "first" });
await tools.jira_create_issue({ summary: "hangs" });
return "never";`
                                ),
                            ],
                            [ready("c2", "Nothing to do.", [])],
                        ],
                        {
                            policy,
                            tools: [
                                {
                                    name: "jira_create_issue",
                                    readOnly: false,
                                    run: (args) =>
                                        args["summary"] === "hangs"
                                            ? Effect.never
                                            : Effect.succeed({
                                                  text: "created",
                                                  isError: false,
                                                  terminate: false,
                                              }),
                                },
                            ],
                            code: {
                                timeoutSeconds: 3,
                                maxTimeoutSeconds: 3,
                                maxCalls: 5,
                                maxOutputChars: 4000,
                            },
                        }
                    );

                yield* executor.start(ticket, [input]);
                yield* Queue.take(reports);

                const seen = resultOf((yield* Ref.get(prompts))[1]!, "c1");

                // The first call of the same tool ended well; it does not hide the one that was cut.
                expect(seen).toContain("[call k-1/c1:1] jira_create_issue: ok");
                expect(seen).toContain(
                    "[call k-1/c1:2] jira_create_issue: cancelled"
                );
                expect(yield* Queue.take(requests)).toEqual({
                    method: "recordUncertain",
                    args: ["k-1", "k-1/c1:2"],
                });
                expect(
                    (yield* journal.outcome("k-1", "k-1/c1:2"))?.text
                ).toContain("may or may not have taken effect");
                expect(yield* journal.unfinished(ticket.id)).toEqual([]);
            })
    );

    it.live(
        "a stop during a script leaves its running inner call interrupted and uncertain",
        () =>
            Effect.gen(function* () {
                const started = yield* Deferred.make<void>();
                const interrupted = yield* Deferred.make<void>();

                const { executor, journal, runs } = yield* agentHarness(
                    [
                        [
                            code(
                                "c1",
                                `await tools.slow_read({}); return "never";`
                            ),
                        ],
                    ],
                    {
                        policy: {
                            ...policy,
                            tools: [{ tool: "slow_*", tier: "read" }],
                        },
                        tools: [
                            {
                                name: "slow_read",
                                readOnly: true,
                                run: () =>
                                    Deferred.succeed(started, undefined).pipe(
                                        Effect.andThen(Effect.never),
                                        Effect.onInterrupt(() =>
                                            Deferred.succeed(
                                                interrupted,
                                                undefined
                                            )
                                        )
                                    ),
                            },
                        ],
                        code: {
                            timeoutSeconds: 3,
                            maxTimeoutSeconds: 3,
                            maxCalls: 5,
                            maxOutputChars: 4000,
                        },
                    }
                );

                yield* executor.start(ticket, [input]);

                // Do not stop until an inner call has an intent and is actually in flight.
                yield* Deferred.await(started).pipe(
                    Effect.timeout("2 seconds")
                );
                expect((yield* Ref.get(runs)).map(([name]) => name)).toEqual([
                    "slow_read",
                ]);
                expect(yield* journal.intent("k-1", "k-1/c1:1")).toBeDefined();
                expect(
                    yield* journal.outcome("k-1", "k-1/c1:1")
                ).toBeUndefined();

                const cut = yield* executor.stop(ticket.id);

                yield* Deferred.await(interrupted).pipe(
                    Effect.timeout("500 millis")
                );
                expect(yield* journal.unfinished(ticket.id)).toEqual([]);
                expect(
                    (yield* journal.outcome("k-1", "k-1/c1:1"))?.isError
                ).toBe(true);
                expect(cut).toEqual([
                    { callId: "k-1/c1:1", tool: "slow_read" },
                ]);
                expect((yield* journal.outcome("k-1", "k-1/c1:1"))?.text).toBe(
                    INTERRUPTED
                );
            })
    );
});

describe("a Policy change while the agent works", () => {
    it.live(
        "runs no further tool call once the person who asked is off the allowed list, and tells the agent why",
        () =>
            Effect.gen(function* () {
                const current = yield* Ref.make(policy);

                const revoked: PolicyConfig = {
                    ...policy,
                    sources: {
                        teams: { allowed: [], bots: [], admission: {} },
                    },
                };

                const { executor, reports, runs, prompts } =
                    yield* agentHarness(
                        [
                            [call("c1", "datadog_search_logs", { query: "a" })],
                            [call("c2", "datadog_search_logs", { query: "b" })],
                            [
                                code(
                                    "c3",
                                    `return await tools.datadog_search_logs({ query: "c" });`
                                ),
                            ],
                            [
                                call("c4", "haumea_report", {
                                    state: "blocked",
                                    text: "I may not go on.",
                                }),
                            ],
                        ],
                        {
                            policy,
                            currentPolicy: Ref.get(current),
                            tools: [
                                {
                                    name: "datadog_search_logs",
                                    readOnly: true,
                                    // The first read ends, then a person saves a Policy without Alice.
                                    run: () =>
                                        Effect.as(Ref.set(current, revoked), {
                                            text: "[]",
                                            isError: false,
                                            terminate: false,
                                        }),
                                },
                            ],
                        }
                    );

                yield* executor.start(ticket, [input]);
                expect((yield* Queue.take(reports)).report.state).toBe(
                    "blocked"
                );

                const seen = yield* Ref.get(prompts);

                // One call ran. The next one, and the one inside a script, did not: a read is refused too.
                expect((yield* Ref.get(runs)).length).toBe(1);
                expect(JSON.stringify(seen[2])).toContain(MANDATE_GONE);
                expect(JSON.stringify(seen[3])).toContain(
                    "The Policy no longer lets this Ticket act"
                );
            })
    );
});

describe("the script's result and declarations", () => {
    it("lists the output, the return value, the error and every call with its id", () => {
        const text = formatScriptResult(
            {
                ok: false,
                error: { kind: "timeout", message: "deadline of 1000 ms" },
                output: [
                    { type: "text", text: "first" },
                    { type: "text", text: "a log line", console: true },
                ],
                calls: [],
            },
            [
                {
                    id: "k-1/c1:1",
                    name: "datadog_search_logs",
                    status: "ok",
                    durationMs: 12,
                },
            ],
            1500,
            4000
        );

        expect(text).toContain("Script failed\nWall time 1.5 seconds");
        expect(text).toContain("first");
        expect(text).toContain(
            "<console_output>\na log line\n</console_output>"
        );
        expect(text).toContain("Script timed out: deadline of 1000 ms");
        expect(text).toContain("[call k-1/c1:1] datadog_search_logs: ok");
        expect(bounded("x".repeat(100), 20)).toContain(
            "80 characters cut from the middle"
        );
    });

    it("declares the tools as TypeScript, and names those over the budget", () => {
        const declared = scriptDeclarations([
            {
                name: "datadog_search_logs",
                description: "Search logs.",
                parameters: {
                    type: "object",
                    properties: { query: { type: "string" } },
                },
                readOnlyHint: true,
                run: () => Effect.die("unused"),
            },
            {
                name: "huge_tool",
                description: "x".repeat(20_000),
                parameters: { type: "object" },
                readOnlyHint: true,
                run: () => Effect.die("unused"),
            },
        ]);

        expect(declared).toContain(
            "datadog_search_logs(args: { query?: string; }): Promise<string>"
        );
        expect(declared).toContain("Also callable");
        expect(declared).toContain("huge_tool");
    });
});
