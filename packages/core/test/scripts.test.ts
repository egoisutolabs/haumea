// Tests of stored scripts: read from a directory with a header, run by name as the tool call `script:<name>` under the
// Policy (confirm without a rule), the arguments as `args`, the inner calls recorded with the run's id.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Queue, Ref, type Schema } from "effect";
import type { Response } from "effect/ai";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import {
    parseStoredScript,
    scriptCatalog,
    StoredScripts,
} from "../src/executor/stored-scripts.ts";
import { agentHarness } from "./support/agent.ts";

const HEADER =
    '// @script: {"description": "The hosts of a service with errors.", "args": {"type": "object", "properties": {"service": {"type": "string"}}}}';

const SOURCE = `${HEADER}
const logs = JSON.parse(await tools.datadog_search_logs({ query: "service:" + args.service }));
return logs.filter((row) => row.errors > 0).map((row) => row.host);`;

const policy = (
    scriptTier: "auto" | "confirm" | "deny" | undefined
): PolicyConfig => ({
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [
        { tool: "datadog_*", tier: "read" },
        ...(scriptTier === undefined
            ? []
            : [{ tool: "script:hosts-with-errors", tier: scriptTier }]),
    ],
});

const tools = [
    {
        name: "datadog_search_logs",
        readOnly: true,
        answer: (args: Record<string, Schema.Json>) =>
            JSON.stringify([
                {
                    host: "a",
                    errors: args["query"] === "service:checkout" ? 2 : 0,
                },
                { host: "b", errors: 0 },
            ]),
    },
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

const ready = (id: string, evidence: ReadonlyArray<string>) =>
    call(id, "haumea_report", {
        state: "ready",
        text: "Host a has errors.",
        evidence: evidence.map((callId) => ({
            call_id: callId,
            claim: "errors",
            quote: '"host":"a","errors":2',
        })),
    });

const withScript = (
    scriptTier: "auto" | "confirm" | "deny" | undefined,
    turns: ReadonlyArray<ReadonlyArray<Response.PartEncoded>>
) =>
    Effect.gen(function* () {
        const dir = mkdtempSync(join(tmpdir(), "haumea-scripts-"));

        writeFileSync(join(dir, "hosts-with-errors.js"), SOURCE);

        return yield* agentHarness(turns, {
            policy: policy(scriptTier),
            tools,
            scripts: StoredScripts.fromDirectory(dir),
        });
    });

describe("stored scripts", () => {
    it.effect(
        "reads a script with its header, and refuses a file without one",
        () =>
            Effect.gen(function* () {
                const script = yield* parseStoredScript(
                    "hosts-with-errors",
                    SOURCE
                );

                expect(script.description).toBe(
                    "The hosts of a service with errors."
                );
                expect(script.args).toMatchObject({ type: "object" });
                expect(script.hash).toHaveLength(16);
                expect(scriptCatalog([script])).toContain(
                    "- hosts-with-errors: The hosts of a service with errors. args:"
                );

                const bad = yield* parseStoredScript("nope", "return 1;").pipe(
                    Effect.flip
                );

                expect(bad.message).toContain(
                    "the first line must be // @script:"
                );

                const badName = yield* parseStoredScript(
                    "Bad Name",
                    SOURCE
                ).pipe(Effect.flip);

                expect(badName.message).toContain("a name must match");
            })
    );

    it.live(
        "runs a stored script as the call script:<name> under an auto rule, with its args, and its inner calls as evidence",
        () =>
            Effect.gen(function* () {
                const { executor, journal, reports, runs } = yield* withScript(
                    "auto",
                    [
                        [
                            call("c1", "haumea_run_script", {
                                name: "hosts-with-errors",
                                args: { service: "checkout" },
                            }),
                        ],
                        [ready("c2", ["k-1/c1:1"])],
                    ]
                );

                yield* executor.start(ticket, [input]);

                const report = yield* Queue.take(reports);

                expect(report.report.state).toBe("ready");
                expect(yield* Ref.get(runs)).toEqual([
                    ["datadog_search_logs", { query: "service:checkout" }],
                ]);

                // The run is a call of its own, recorded with the script's hash; the inner call hangs off its id.
                const run = yield* journal.intent("k-1", "c1");

                expect(run).toMatchObject({
                    tool: "script:hosts-with-errors",
                    replay: "unsafe",
                });
                expect(run?.args["script_hash"]).toHaveLength(16);
                expect((yield* journal.outcome("k-1", "c1"))?.text).toContain(
                    'return: ["a"]'
                );
                expect(yield* journal.intent("k-1", "k-1/c1:1")).toMatchObject({
                    tool: "datadog_search_logs",
                });
            })
    );

    it.live(
        "does not run without a rule, needs an approval under a confirm rule, is denied by a deny rule, and refuses an unknown name",
        () =>
            Effect.gen(function* () {
                const denied = yield* withScript("deny", [
                    [
                        call("c1", "haumea_run_script", {
                            name: "hosts-with-errors",
                            args: {},
                        }),
                    ],
                    [call("c2", "haumea_run_script", { name: "nope" })],
                    [ready("c3", [])],
                ]);

                yield* denied.executor.start(ticket, [input]);
                yield* Queue.take(denied.reports);

                const prompts = yield* Ref.get(denied.prompts);
                const text = JSON.stringify(prompts);

                expect(text).toContain(
                    "Not run: The Policy denies script:hosts-with-errors."
                );
                expect(text).toContain('No stored script is named \\"nope\\"');
                expect(yield* Ref.get(denied.runs)).toEqual([]);

                const unruled = yield* withScript(undefined, [
                    [
                        call("c1", "haumea_run_script", {
                            name: "hosts-with-errors",
                            args: {},
                        }),
                    ],
                    [ready("c2", [])],
                ]);

                yield* unruled.executor.start(ticket, [input]);
                yield* Queue.take(unruled.reports);

                // There is no default tier: a script that no rule names does not run.
                expect(
                    JSON.stringify(yield* Ref.get(unruled.prompts))
                ).toContain(
                    "Not run: No tool rule of the Policy names script:hosts-with-errors"
                );
                expect(yield* Ref.get(unruled.runs)).toEqual([]);

                const asking = yield* withScript("confirm", [
                    [
                        call("c1", "haumea_run_script", {
                            name: "hosts-with-errors",
                            args: { service: "checkout" },
                        }),
                    ],
                    [ready("c2", [])],
                ]);

                yield* asking.executor.start(ticket, [input]);

                // Under a `confirm` rule an approval card goes out and the run waits for the answer.
                const pending = yield* asking.approvals.pending.pipe(
                    Effect.repeat({ until: (all) => all.length > 0 }),
                    Effect.timeout("5 seconds")
                );

                expect(pending[0]?.tool).toBe("script:hosts-with-errors");
                expect((yield* Ref.get(asking.sent)).at(-1)?.purpose).toBe(
                    "approval"
                );
            })
    );
});
