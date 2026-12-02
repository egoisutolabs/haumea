// Stored-script authority is checked twice: the wrapper's tier never grants authority to an inner call.
import { expect, it } from "@effect/vitest";
import { Effect, Layer, Queue, Ref } from "effect";
import type { Response } from "effect/ai";
import type { ToolArgs } from "../src/agent/tool.ts";
import type { Approvals } from "../src/core/approvals.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { ToolTier } from "../src/core/policy/config.ts";
import {
    parseStoredScript,
    StoredScripts,
} from "../src/executor/stored-scripts.ts";
import { agentHarness } from "./support/agent.ts";

const CHANNELS = [{ source: "teams", address: "ops" }];
const INNER = "authority/c1:1";

const call = (
    id: string,
    name: string,
    params: ToolArgs
): Response.PartEncoded => ({
    type: "tool-call",
    id,
    name,
    params,
    providerExecuted: false,
});

const setup = (outer: ToolTier, inner: ToolTier, inferred = false) =>
    Effect.gen(function* () {
        const script = yield* parseStoredScript(
            "publish",
            `// @script: {"description":"Publish an issue."}
return await tools.jira_create_issue({ project: "OPS" });`
        );

        const ticket: Ticket = {
            id: "authority",
            title: "Publish issue",
            originTriggerId: "t1",
            threads: ["teams:ops"],
            channels: CHANNELS,
            reports: [],
            mandate: {
                policyVersion: "p1",
                strength: inferred ? "inferred" : "explicit",
                actor: { source: "teams", id: "operator", human: true },
                // Both Mandates hold under the Policy below: a listed person asked, or a rule matched an event.
                basis: {
                    via: inferred ? "followup" : "addressed",
                    source: "teams",
                    row: "ops",
                },
                rules: inferred ? ["r1"] : [],
                scope: "Publish an issue",
            },
        };

        const harness = yield* agentHarness(
            [
                [call("c1", "haumea_run_script", { name: "publish" })],
                [
                    call("c2", "haumea_report", {
                        state: "ready",
                        text: "Attempt finished.",
                        evidence: [],
                    }),
                ],
            ],
            {
                policy: {
                    mode: "auto",
                    rules: [
                        {
                            id: "r1",
                            name: "Events",
                            enabled: true,
                            instruction: "Look into it.",
                        },
                    ],
                    sources: {
                        teams: {
                            allowed: [{ id: "operator" }],
                            bots: [],
                            admission: {},
                        },
                    },
                    tools: [
                        { tool: "script:publish", tier: outer },
                        { tool: "jira_create_issue", tier: inner },
                    ],
                },
                tools: [{ name: "jira_create_issue", readOnly: false }],
                scripts: Layer.succeed(StoredScripts, { all: [script] }),
            }
        );

        yield* harness.executor.start(ticket, [
            { id: "t1", text: "Publish.", from: "operator", human: true },
        ]);

        return { ...harness, script };
    });

const pending = (approvals: Approvals["Service"], tool: string) =>
    approvals.pending.pipe(
        Effect.map((all) => all.find((request) => request.tool === tool)),
        Effect.tap(() => Effect.sleep("5 millis")),
        Effect.repeat({ until: (request) => request !== undefined }),
        Effect.timeout("5 seconds"),
        Effect.map((request) => {
            if (request === undefined)
                throw new Error("Approval did not appear");

            return request;
        })
    );

for (const outer of ["auto", "confirm"] as const) {
    it.live(`${outer} script authority cannot override an inner deny`, () =>
        Effect.gen(function* () {
            const h = yield* setup(outer, "deny");

            if (outer === "confirm") {
                const request = yield* pending(h.approvals, "script:publish");

                expect(yield* Ref.get(h.runs)).toEqual([]);
                expect(
                    yield* h.journal.intent("authority", "c1")
                ).toBeUndefined();
                expect(
                    yield* h.approvals.answer(
                        { approvalId: request.id, verdict: "approve" },
                        CHANNELS
                    )
                ).toBe(true);
            }

            yield* Queue.take(h.reports).pipe(Effect.timeout("5 seconds"));
            expect(yield* Ref.get(h.runs)).toEqual([]);
            expect(yield* h.approvals.pending).toEqual([]);
            expect(yield* h.journal.intent("authority", "c1")).toMatchObject({
                tool: "script:publish",
                args: { script_hash: h.script.hash },
            });
            expect(yield* h.journal.intent("authority", INNER)).toBeUndefined();
            expect(yield* h.journal.outcome("authority", "c1")).toMatchObject({
                isError: true,
            });
            expect(
                (yield* h.journal.outcome("authority", "c1"))?.text
            ).toContain("The Policy denies jira_create_issue");
        })
    );
}

for (const inferred of [false, true]) {
    it.live(
        `${inferred ? "inferred auto" : "explicit confirm"} inner call needs its own scoped approval`,
        () =>
            Effect.gen(function* () {
                const h = yield* setup(
                    "auto",
                    inferred ? "auto" : "confirm",
                    inferred
                );

                let outerApproval: string | undefined;

                if (inferred) {
                    const request = yield* pending(
                        h.approvals,
                        "script:publish"
                    );

                    outerApproval = request.id;
                    expect(yield* Ref.get(h.runs)).toEqual([]);
                    expect(
                        yield* h.approvals.answer(
                            { approvalId: request.id, verdict: "approve" },
                            CHANNELS
                        )
                    ).toBe(true);
                }

                const request = yield* pending(
                    h.approvals,
                    "jira_create_issue"
                );

                expect(request.id).not.toBe(outerApproval);
                expect(yield* Ref.get(h.runs)).toEqual([]);
                expect(
                    yield* h.journal.intent("authority", "c1")
                ).toMatchObject({
                    tool: "script:publish",
                });
                expect(
                    yield* h.journal.intent("authority", INNER)
                ).toBeUndefined();
                expect(
                    yield* h.approvals.answer(
                        { approvalId: request.id, verdict: "approve" },
                        [{ source: "teams", address: "unrelated" }]
                    )
                ).toBe(false);
                expect(
                    yield* h.approvals.answer(
                        { approvalId: request.id, verdict: "approve" },
                        [{ source: "other", address: "ops" }]
                    )
                ).toBe(false);
                expect(yield* Ref.get(h.runs)).toEqual([]);
                expect(
                    yield* h.approvals.answer(
                        { approvalId: request.id, verdict: "approve" },
                        CHANNELS
                    )
                ).toBe(true);
                yield* Queue.take(h.reports).pipe(Effect.timeout("5 seconds"));

                expect(yield* Ref.get(h.runs)).toEqual([
                    ["jira_create_issue", { project: "OPS" }],
                ]);
                expect(
                    yield* h.journal.intent("authority", INNER)
                ).toMatchObject({
                    tool: "jira_create_issue",
                    approvalId: request.id,
                });
                expect(
                    yield* h.journal.outcome("authority", INNER)
                ).toMatchObject({
                    isError: false,
                });
                expect(
                    (yield* h.journal.intent("authority", "c1"))?.approvalId
                ).toBe(outerApproval);
            })
    );
}
