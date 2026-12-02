// The catalog's execution rules are consumed by the real call runner: ownership fences short host writes,
// while long host work stays outside that transaction and ordinary tools keep their intents and outcomes.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Ref } from "effect";
import { Journal, MemoryJournal } from "../src/agent/journal.ts";
import { errorOutput, textOutput, type AgentTool } from "../src/agent/tool.ts";
import { Approvals, MemoryApprovalLog } from "../src/core/approvals.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { PolicySource, type OutboundMessage } from "../src/core/ports.ts";
import { MemoryTimers } from "../src/core/timers.ts";
import {
    hostToolCatalog,
    type HostToolRules,
} from "../src/executor/host/tool-catalog.ts";
import { hostTools } from "../src/executor/host/tools.ts";
import { NOT_OWNER } from "../src/executor/host/tool.ts";
import { boundGuard } from "../src/executor/guard.ts";
import { runToolCall, type ToolRunDeps } from "../src/executor/tool/run.ts";
import { recordingOutbox, sourceFacts } from "./support/ports.ts";

const ticket: Ticket = {
    id: "ticket",
    title: "Work",
    originTriggerId: "input",
    threads: [],
    channels: [],
    reports: [],
    mandate: {
        policyVersion: "v1",
        strength: "explicit",
        scope: "Work",
        rules: [],
        actor: { source: "test", id: "alice", human: true },
        basis: { via: "addressed", source: "test", row: "work" },
    },
};

const harness = (owns: boolean, rules: HostToolRules = hostTools) =>
    Effect.gen(function* () {
        const sent = yield* Ref.make<ReadonlyArray<OutboundMessage>>([]);
        const fences = yield* Ref.make<ReadonlyArray<string>>([]);
        const ran = yield* Ref.make<ReadonlyArray<string>>([]);

        const services = yield* Layer.build(
            Layer.mergeAll(
                Layer.succeed(PolicySource, {
                    current: Effect.succeed<PolicyConfig>({
                        mode: "auto",
                        rules: [],
                        sources: {
                            test: {
                                allowed: [{ id: "alice" }],
                                bots: [],
                                admission: {},
                            },
                        },
                        tools: [{ tool: "*", tier: "auto" }],
                    }),
                }),
                sourceFacts(),
                recordingOutbox(sent),
                Approvals.layer.pipe(
                    Layer.provide(MemoryApprovalLog),
                    Layer.provide(MemoryTimers)
                )
            )
        );

        const journal = yield* Journal.pipe(Effect.provide(MemoryJournal));

        const deps = {
            journal,
            guard: boundGuard(services),
            hostTools: rules,
            calls: {
                owned: (id, assignment, stale, work) =>
                    Ref.update(fences, (all) => [
                        ...all,
                        `${id}/${assignment}`,
                    ]).pipe(
                        Effect.andThen(() =>
                            owns ? work : Effect.succeed(stale)
                        )
                    ),
                recordUncertain: () => Effect.void,
            },
        } satisfies ToolRunDeps;

        const session = {
            ticket,
            assignmentId: "attempt",
            approved: new Map<string, string>(),
        };

        const run = (name: string) => {
            const tool: AgentTool = {
                name,
                description: name,
                parameters: {},
                readOnlyHint: true,
                run: () =>
                    Ref.update(ran, (all) => [...all, name]).pipe(
                        Effect.as(textOutput("done"))
                    ),
            };

            return runToolCall(
                deps,
                session,
                { id: name, name, args: {} },
                tool
            );
        };

        return { run, journal, fences, ran };
    });

describe("host tool execution", () => {
    it.effect(
        "fences every built-in short write when its assignment lost ownership",
        () =>
            Effect.gen(function* () {
                const h = yield* harness(false);

                for (const name of [
                    "haumea_handback",
                    "haumea_thread_unrelated",
                    "haumea_thread_follow",
                    "haumea_watch",
                    "haumea_watch_cancel",
                    "haumea_schedule",
                    "haumea_schedule_cancel",
                ])
                    expect(yield* h.run(name)).toEqual(errorOutput(NOT_OWNER));

                expect(yield* Ref.get(h.ran)).toEqual([]);
                expect(yield* Ref.get(h.fences)).toHaveLength(7);
                expect(yield* h.journal.unfinished(ticket.id)).toEqual([]);
            })
    );

    it.effect(
        "executes an owned host write without an external-call intent",
        () =>
            Effect.gen(function* () {
                const h = yield* harness(true);

                expect(yield* h.run("haumea_schedule")).toEqual(
                    textOutput("done")
                );
                expect(yield* Ref.get(h.fences)).toEqual(["ticket/attempt"]);
                expect(yield* Ref.get(h.ran)).toEqual(["haumea_schedule"]);
                expect(
                    yield* h.journal.intent(ticket.id, "haumea_schedule")
                ).toBeUndefined();
            })
    );

    it.effect(
        "keeps a script, helper, report and approval-capable tools outside the short-write transaction",
        () =>
            Effect.gen(function* () {
                const h = yield* harness(true);

                for (const name of [
                    "haumea_code",
                    "haumea_run_script",
                    "haumea_delegate",
                    "haumea_report",
                    "haumea_reach_out",
                    "haumea_remember",
                    "haumea_forget",
                ])
                    expect(yield* h.run(name)).toEqual(textOutput("done"));

                expect(yield* Ref.get(h.fences)).toEqual([]);
            })
    );

    it.effect(
        "uses an injected registration for a new command while an unregistered haumea name remains journaled",
        () =>
            Effect.gen(function* () {
                const catalog = hostToolCatalog([
                    {
                        execution: { application_command: "transaction" },
                        build: () => [],
                    },
                ]);

                const h = yield* harness(false, catalog);

                expect(yield* h.run("application_command")).toEqual(
                    errorOutput(NOT_OWNER)
                );
                expect(yield* h.run("haumea_unregistered")).toEqual(
                    textOutput("done")
                );
                expect(yield* Ref.get(h.ran)).toEqual(["haumea_unregistered"]);
                expect(
                    yield* h.journal.intent(ticket.id, "haumea_unregistered")
                ).toMatchObject({ replay: "unsafe" });
                expect(
                    yield* h.journal.outcome(ticket.id, "haumea_unregistered")
                ).toMatchObject(textOutput("done"));
            })
    );
});
