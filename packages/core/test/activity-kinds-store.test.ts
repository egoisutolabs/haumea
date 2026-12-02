// Both Stores index a Ticket by its opening and its unknown outcomes, and an upgraded database does too.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { ApprovalLog } from "../src/core/approvals.ts";
import { Store } from "../src/core/ports.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";
import { activityTicket } from "./support/plugin/activity.ts";

const request = (id: string) => ({
    id,
    ticketId: "t",
    tool: "deploy",
    summary: "s",
    channels: [],
});

describe("activity kinds in the Store", () => {
    it.each([
        ["memory", MemoryStore],
        ["sqlite", sqliteAt(":memory:")],
    ] as const)(
        "reads a Ticket on %s by its opening and by a call with an unknown outcome",
        async (_name, layer) => {
            await Effect.runPromise(
                Effect.gen(function* () {
                    const store = yield* Store;

                    const opened = {
                        ...activityTicket(0),
                        reports: [],
                        assignments: [
                            {
                                id: "t:a0",
                                state: "pending" as const,
                                createdAt: new Date(1000).toISOString(),
                            },
                        ],
                    };

                    yield* store.saveTicket(opened);
                    expect(
                        yield* store.ticketsSince({ at: 1001 }, 200)
                    ).toEqual([]);
                    expect(
                        (yield* store.ticketsSince({ at: 1000 }, 200)).map(
                            (row) => row.id
                        )
                    ).toEqual(["t"]);
                    yield* store.saveTicket({
                        ...opened,
                        uncertain: [
                            {
                                callId: "c",
                                tool: "restart",
                                at: new Date(1004).toISOString(),
                            },
                        ],
                    });
                    expect(
                        (yield* store.ticketsSince({ at: 1004 }, 200)).map(
                            (row) => row.id
                        )
                    ).toEqual(["t"]);
                    expect(
                        yield* store.ticketsSince({ at: 1005 }, 200)
                    ).toEqual([]);
                }).pipe(Effect.provide(layer))
            );
        }
    );

    it("upgrades a database: old Approvals stay out of the feed, old Tickets get their new times", async () => {
        const dir = mkdtempSync(join(tmpdir(), "haumea-approval-activity-"));
        const file = join(dir, "state.db");
        const legacy = new DatabaseSync(file);
        legacy.exec(`
            CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY, created_at TEXT DEFAULT current_timestamp, name TEXT NOT NULL);
            INSERT INTO effect_sql_migrations (migration_id, name) VALUES (15, 'activity_times');
            CREATE TABLE tickets (id TEXT PRIMARY KEY, open INTEGER NOT NULL, body TEXT NOT NULL, activity_at INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE approvals (id TEXT PRIMARY KEY, body TEXT NOT NULL, state TEXT NOT NULL);
        `);
        legacy
            .prepare("INSERT INTO approvals VALUES ('old', ?, 'approve')")
            .run(JSON.stringify(request("old")));

        const cut = {
            ...activityTicket(1000),
            assignments: [
                {
                    id: "t:a0",
                    state: "pending",
                    createdAt: new Date(900).toISOString(),
                },
            ],
            uncertain: [
                {
                    callId: "c",
                    tool: "restart",
                    at: new Date(1500).toISOString(),
                },
            ],
        };

        legacy
            .prepare("INSERT INTO tickets VALUES ('t', 1, ?, 1000)")
            .run(JSON.stringify(cut));
        legacy.close();

        try {
            await Effect.runPromise(
                Effect.gen(function* () {
                    const log = yield* ApprovalLog;
                    expect(yield* log.get("old")).toMatchObject({
                        state: "approve",
                        askedAt: 0,
                    });
                    expect(yield* log.since({ at: 1 }, 200)).toEqual([]);
                    const store = yield* Store;
                    expect(
                        (yield* store.ticketsSince({ at: 1500 }, 200)).map(
                            (row) => row.id
                        )
                    ).toEqual(["t"]);
                }).pipe(Effect.provide(sqliteAt(file)))
            );
            const plan = new DatabaseSync(file);

            const steps = plan
                .prepare(
                    "EXPLAIN QUERY PLAN SELECT body FROM approvals WHERE (activity_at, id) > (?, ?) ORDER BY activity_at, id LIMIT 200"
                )
                .all(1, "a");

            plan.close();
            expect(JSON.stringify(steps)).toContain("approvals_activity");
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
