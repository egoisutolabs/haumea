// One real Ticket and the run of its tool calls as the Executor makes them (`executor/tool/run.ts`), with the
// recovery of its calls, on the memory records or on SQLite. For tests of what a call leaves in the Journal and on
// the Ticket.
import { Context, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { Journal } from "../../src/agent/journal.ts";
import type { AgentTool, ToolArgs } from "../../src/agent/tool.ts";
import type { ToolTier } from "../../src/core/policy/config.ts";
import { Assessment, Store } from "../../src/core/ports.ts";
import { currentAssignment } from "../../src/core/models/ticket.ts";
import { callPermission } from "../../src/executor/call-permission.ts";
import { boundGuard } from "../../src/executor/guard.ts";
import { workerSlots } from "../../src/executor/slots.ts";
import { recoverCutCalls } from "../../src/executor/reconcile.ts";
import { newRecoveryLock } from "../../src/executor/recovery-lock.ts";
import type { CallGates } from "../../src/executor/tool/gates.ts";
import { runToolCall } from "../../src/executor/tool/run.ts";
import { databaseAt } from "../../src/store/sqlite/database.ts";
import { sqliteOn } from "../../src/store/sqlite/live.ts";
import { engineHarness } from "./harness.ts";

/** The records a fixture can run on. */
export const RECORDS = ["memory", "sqlite"] as const;

/**
 * Open a Ticket whose Policy gives each tool its tier. `call` runs one call of it, `recover` is the recovery of
 * its calls as a new session makes it, and `unchecked` lists the calls the Ticket keeps for a person.
 */
export const toolRunFixture = (
    kind: (typeof RECORDS)[number],
    tools: ReadonlyArray<AgentTool>,
    tiers: Readonly<Record<string, ToolTier>>,
    /** The gates of the recovery, such as a plugin's hooks. None by default. */
    gates: CallGates = {
        before: () => Effect.succeed(undefined),
        after: () => Effect.void,
    }
) =>
    Effect.gen(function* () {
        const database = databaseAt(":memory:");

        const sqlite =
            kind === "sqlite"
                ? yield* Layer.build(
                      sqliteOn(database).pipe(Layer.provideMerge(database))
                  )
                : undefined;

        const h = yield* engineHarness(
            {
                mode: "auto",
                rules: [],
                sources: {
                    teams: {
                        allowed: [{ id: "alice" }],
                        bots: [],
                        admission: {},
                    },
                },
                tools: Object.entries(tiers).map(([tool, tier]) => ({
                    tool,
                    tier,
                })),
            },
            Assessment.Accept({
                title: "Tool run",
                scope: "Run the tools",
                rules: [],
                acknowledgement: "",
                reason: "asked",
            }),
            sqlite === undefined
                ? { tools }
                : {
                      tools,
                      storage: Layer.succeed(Store, Context.get(sqlite, Store)),
                  }
        );

        yield* h.engine.receive({
            id: "run",
            source: "teams",
            threads: ["teams:c1"],
            actor: { source: "teams", id: "alice", human: true },
            addressed: "mention",
            scope: { row: "ops", observed: false },
            text: "Run the tools",
            channels: [{ source: "teams", address: "c1" }],
            at: "2026-12-01T00:00:00Z",
        });

        const ticket = yield* h.store.ticket("k-run");

        if (ticket === undefined) throw new Error("Ticket missing");

        const journal =
            sqlite === undefined
                ? Context.get(h.context, Journal)
                : Context.get(sqlite, Journal);

        const guard = boundGuard(h.context);
        const toolsByName = new Map(tools.map((tool) => [tool.name, tool]));

        // The Ticket's first Assignment runs, as after its launch: a call needs a run that owns the Ticket.
        const assignmentId = currentAssignment(ticket)?.id ?? "";

        yield* h.raw.assignmentStarted(ticket.id, assignmentId);

        const session = {
            ticket,
            assignmentId,
            approved: new Map<string, string>(),
            slot: false,
            waits: 0,
        };

        const slots = yield* workerSlots(1);

        const call = (id: string, name: string, args: ToolArgs = {}) => {
            const tool = toolsByName.get(name);

            if (tool === undefined) throw new Error(`no tool ${name}`);

            return runToolCall(
                {
                    journal,
                    calls: {
                        recordUncertain: h.raw.recordUncertain,
                        // No host tool runs here: a guarded call writes through the Journal.
                        owned: (_ticket, _assignment, _refused, run) => run,
                    },
                    guard,
                    hostTools: {
                        names: new Set(),
                        execution: () => undefined,
                    },
                },
                session,
                { id, name, args },
                tool
            );
        };

        /** Whether the host lets a call of the session run: ownership, the gates, the held-back rule, the guard. */
        const permit = (id: string, name: string, args: ToolArgs = {}) => {
            const tool = toolsByName.get(name);

            if (tool === undefined) throw new Error(`no tool ${name}`);

            return callPermission(
                {
                    sessions: { get: () => session },
                    store: h.store,
                    slots,
                    guard,
                    hostTools: {
                        names: new Set(),
                        execution: () => undefined,
                    },
                    gates: {
                        before: () => Effect.succeed(undefined),
                        after: () => Effect.void,
                    },
                },
                session,
                { id, name, args },
                tool
            );
        };

        const recover = recoverCutCalls(
            {
                journal,
                store: h.store,
                calls: h.raw,
                guard,
                gates,
                toolsByName: () => toolsByName,
                hostTools: { names: new Set<string>() },
                config: { maxResultChars: 40_000 },
                lock: newRecoveryLock(),
            },
            ticket
        );

        const unchecked = Effect.map(h.store.ticket(ticket.id), (stored) =>
            (stored?.uncertain ?? [])
                .filter((entry) => entry.checkedAt === undefined)
                .map((entry) => entry.callId)
        );

        return {
            harness: h,
            ticket,
            permit,
            call,
            journal,
            recover,
            unchecked,
            /** The database of a SQLite fixture, for a test that writes a row as an older haumea did. */
            sql:
                sqlite === undefined
                    ? undefined
                    : Context.get(sqlite, SqlClient.SqlClient),
        };
    });
