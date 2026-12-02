// Activity indexes backfill existing records and remain usable after a database upgrade.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { Store } from "../../src/core/ports.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { activityTicket, decision } from "../support/plugin/activity.ts";

it("backfills Report, end and Decision times and uses indexes for later reads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-activity-"));
    const file = join(dir, "state.db");
    const legacy = new DatabaseSync(file);
    legacy.exec(`
        CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY, created_at TEXT DEFAULT current_timestamp, name TEXT NOT NULL);
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES (14, 'lessons');
        CREATE TABLE tickets (id TEXT PRIMARY KEY, open INTEGER NOT NULL, body TEXT NOT NULL);
        CREATE TABLE approvals (id TEXT PRIMARY KEY, body TEXT NOT NULL, state TEXT NOT NULL);
        CREATE TABLE decisions (id TEXT PRIMARY KEY, thread_key TEXT NOT NULL, body TEXT NOT NULL);
    `);

    for (const row of [
        decision("old", 999),
        decision("edge", 1000),
        { ...decision("invalid", 0), at: "invalid" },
    ])
        legacy
            .prepare("INSERT INTO decisions VALUES (?, ?, ?)")
            .run(row.id, row.threadKey, JSON.stringify(row));

    for (const ticket of [
        { ...activityTicket(1000), id: "reported" },
        {
            ...activityTicket(999),
            id: "ended",
            ended: {
                at: new Date(1001).toISOString(),
                by: "person",
                outcome: "stopped",
            },
        },
    ])
        legacy
            .prepare("INSERT INTO tickets VALUES (?, 0, ?)")
            .run(ticket.id, JSON.stringify(ticket));
    legacy.close();

    try {
        await Effect.runPromise(
            Effect.gen(function* () {
                const store = yield* Store;
                expect(
                    (yield* store.decisionsSince({ at: 1000 }, 200)).map(
                        (row) => row.id
                    )
                ).toEqual(["edge"]);
                expect(
                    (yield* store.ticketsSince({ at: 1000 }, 200)).map(
                        (row) => row.id
                    )
                ).toEqual(["reported", "ended"]);
                expect(
                    (yield* store.ticketsSince({ at: 1001 }, 200)).map(
                        (row) => row.id
                    )
                ).toEqual(["ended"]);
                expect(
                    yield* store.decisionsSince({ at: 1000, id: "edge" }, 1)
                ).toEqual([]);
                expect(
                    (yield* store.ticketsSince(
                        { at: 1000, id: "reported" },
                        1
                    )).map((row) => row.id)
                ).toEqual(["ended"]);
            }).pipe(Effect.provide(sqliteAt(file)))
        );
        const upgraded = new DatabaseSync(file);

        try {
            for (const table of ["decisions", "tickets"]) {
                const plan = upgraded
                    .prepare(
                        `EXPLAIN QUERY PLAN SELECT body FROM ${table} WHERE activity_at >= ? ORDER BY activity_at, id LIMIT 200`
                    )
                    .all(1000);

                expect(JSON.stringify(plan)).toContain(`${table}_activity`);
                expect(JSON.stringify(plan)).not.toContain("SCAN");

                const pagePlan = upgraded
                    .prepare(
                        `EXPLAIN QUERY PLAN SELECT body FROM ${table} WHERE (activity_at, id) > (?, ?) ORDER BY activity_at, id LIMIT 200`
                    )
                    .all(1000, "a");

                expect(JSON.stringify(pagePlan)).toContain(`${table}_activity`);
                expect(JSON.stringify(pagePlan)).not.toContain("SCAN");
            }
        } finally {
            upgraded.close();
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
