// Shared real Engine records for recovery and authority regression tests.
import { Context, Effect, Layer } from "effect";
import { Prompt } from "effect/ai";
import { Journal } from "../../src/agent/journal.ts";
import { textOutput, type AgentTool } from "../../src/agent/tool.ts";
import { Assessment, Store } from "../../src/core/ports.ts";
import type { ToolTier } from "../../src/core/policy/config.ts";
import { boundGuard } from "../../src/executor/guard.ts";
import { recoverCutCalls } from "../../src/executor/reconcile.ts";
import { newRecoveryLock } from "../../src/executor/recovery-lock.ts";
import type { CallGates } from "../../src/executor/tool/gates.ts";
import { engineHarness, type HarnessOptions } from "../support/harness.ts";

/** Open a real Ticket and expose a fresh recovery function over its retained records. */
export const recoveryFixture = (
    tier: ToolTier = "auto",
    gates?: CallGates,
    records?: {
        readonly store: Store["Service"];
        readonly journal: Journal["Service"];
    }
) =>
    Effect.gen(function* () {
        let runs = 0;
        let lookups = 0;
        let answer: "done" | "not done" | undefined = "done";

        const tool: AgentTool = {
            name: "receipt_write",
            description: "Read a receipt",
            parameters: {},
            readOnlyHint: false,
            run: () =>
                Effect.sync(() => {
                    runs++;

                    return textOutput("ran");
                }),
            reconcile: () =>
                Effect.sync(() => {
                    lookups++;

                    return answer;
                }),
        };

        const policy = {
            mode: "auto" as const,
            rules: [],
            sources: {
                teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
            },
            tools: [{ tool: tool.name, tier }],
        };

        const options: HarnessOptions =
            records === undefined
                ? { tools: [tool], gates }
                : {
                      tools: [tool],
                      gates,
                      storage: Layer.succeed(Store, records.store),
                  };

        const h = yield* engineHarness(
            policy,
            Assessment.Accept({
                title: "Receipt",
                scope: "Check receipt",
                rules: [],
                acknowledgement: "",
                reason: "asked",
            }),
            options
        );

        yield* h.engine.receive({
            id: "receipt",
            source: "teams",
            threads: ["teams:c1"],
            actor: { source: "teams", id: "alice", human: true },
            addressed: "mention",
            scope: { row: "ops", observed: false },
            text: "Check receipt",
            channels: [{ source: "teams", address: "c1" }],
            at: "2026-11-08T00:00:00Z",
        });
        const ticket = yield* h.store.ticket("k-receipt");

        if (ticket === undefined) throw new Error("Ticket missing");
        const journal = records?.journal ?? Context.get(h.context, Journal);
        const config = { maxResultChars: 40000 };

        const defaults = {
            journal,
            toolsByName: () => new Map([[tool.name, tool]]),
            config,
            guard: boundGuard(h.context),
            lock: newRecoveryLock(),
            calls: h.raw,
            store: h.store,
            hostTools: { names: new Set<string>() },
            gates: gates ?? {
                before: () => Effect.succeed(undefined),
                after: () => Effect.void,
            },
        };

        const recover = (overrides: Partial<typeof defaults> = {}) =>
            recoverCutCalls({ ...defaults, ...overrides }, ticket);

        const seed = (orphan = false) =>
            Effect.gen(function* () {
                yield* journal.begin({
                    id: "cut",
                    ticketId: ticket.id,
                    tool: tool.name,
                    args: {},
                    replay: tier === "read" ? "safe" : "unsafe",
                });

                if (!orphan)
                    yield* journal.append(
                        ticket.id,
                        Prompt.makeMessage("assistant", {
                            content: [
                                Prompt.makePart("tool-call", {
                                    id: "cut",
                                    name: tool.name,
                                    params: {},
                                    providerExecuted: false,
                                }),
                            ],
                        })
                    );
            });

        return {
            ...h,
            journal,
            ticket,
            tool,
            seed,
            recover,
            lock: defaults.lock,
            firstPolicy: policy,
            counts: () => ({ runs, lookups }),
            answer: (value: typeof answer) => {
                answer = value;
            },
        };
    });
