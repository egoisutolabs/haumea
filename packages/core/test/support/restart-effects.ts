// Owns retained storage and manual execution effects for restart order tests.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Context, Effect, Layer } from "effect";
import { Prompt } from "effect/ai";
import { textOutput, type AgentTool } from "../../src/agent/tool.ts";
import { MemoryJournal } from "../../src/agent/journal.ts";
import { MemoryApprovalLog } from "../../src/core/approvals.ts";
import { EffectQueue, MemoryEffects } from "../../src/core/effects.ts";
import { MemoryLessons } from "../../src/core/lessons.ts";
import { MemoryReceipts } from "../../src/core/outbox.ts";
import { MemoryPolicyStore } from "../../src/core/policy/store.ts";
import { MemoryTimers } from "../../src/core/timers.ts";
import { ExecutionEffects } from "../../src/executor/queued.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { process } from "./process.ts";

/** A real process with retained state and no background effect runner. */
export type RestartProcess = Effect.Success<ReturnType<typeof process>>;

/** Memory keeps service instances; SQLite closes and reopens its file in each process scope. */
export const restartStorage = (kind: "memory" | "sqlite") =>
    Effect.gen(function* () {
        if (kind === "memory") {
            const context = yield* Layer.build(
                Layer.mergeAll(
                    MemoryStore,
                    MemoryJournal,
                    MemoryEffects,
                    MemoryTimers,
                    MemoryReceipts,
                    MemoryApprovalLog,
                    MemoryLessons,
                    MemoryPolicyStore
                )
            );

            return () => Layer.succeedContext(context);
        }

        const directory = yield* Effect.acquireRelease(
            Effect.sync(() => mkdtempSync(join(tmpdir(), "haumea-restart-"))),
            (path) =>
                Effect.sync(() =>
                    rmSync(path, { recursive: true, force: true })
                )
        );

        return () => sqliteAt(join(directory, "state.db"));
    });

/** Run a queued effect by hand and acknowledge that exact queue generation. */
export const runExecution = (live: RestartProcess, kind: string, key: string) =>
    Effect.gen(function* () {
        const queue = Context.get(live.context, EffectQueue);

        const row = (yield* queue.rows(kind, 100)).find(
            (entry) => entry.key === key
        );

        const handler = Context.get(live.context, ExecutionEffects).get(kind);

        if (row === undefined || handler === undefined)
            throw new Error(`Missing ${kind}: ${key}`);
        yield* handler.run(row.payload, row.key, row.attempts);
        yield* queue.complete(row);
    });

/** Persist exactly the intent and missing transcript result left by a cut call. */
export const seedCut = (live: RestartProcess, read: boolean, inner: boolean) =>
    Effect.gen(function* () {
        yield* live.journal.begin({
            id: "cut",
            ticketId: "k-m1",
            tool: "jira_create_issue",
            args: {},
            replay: read ? "safe" : "unsafe",
        });

        if (!inner)
            yield* live.journal.append(
                "k-m1",
                Prompt.makeMessage("assistant", {
                    content: [
                        Prompt.makePart("tool-call", {
                            id: "cut",
                            name: "jira_create_issue",
                            params: {},
                            providerExecuted: false,
                        }),
                    ],
                })
            );
    });

/** Observe executions separately from read-only reconciliation lookups. */
export const recoveryTool = (
    kind: "read" | "write" | "done" | "not done" | "unknown"
) => {
    let runs = 0;
    let lookups = 0;

    const tool: AgentTool = {
        name: "jira_create_issue",
        description: "A recorded operation",
        parameters: {},
        readOnlyHint: kind === "read",
        run: () =>
            Effect.sync(() => {
                runs++;

                return textOutput("read again");
            }),
    };

    const reconcile = () =>
        Effect.sync(() => {
            lookups++;

            return kind === "done" || kind === "not done" ? kind : undefined;
        });

    return {
        tool:
            kind === "read" || kind === "write" ? tool : { ...tool, reconcile },
        counts: () => ({ runs, lookups }),
    };
};
