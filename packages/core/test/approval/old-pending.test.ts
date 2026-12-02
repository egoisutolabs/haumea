// An Approval that waited before the activity feed existed ends at the next start, and the feed never names it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect, Layer } from "effect";
import { expect, it, vi } from "vitest";
import { ApprovalLog, Approvals } from "../../src/core/approvals.ts";
import { MemoryTimers } from "../../src/core/timers.ts";
import { approvalEntries } from "../../src/plugins/activity/entries.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";

const request = (id: string) => ({
    id,
    ticketId: "t",
    tool: "deploy",
    summary: "s",
    channels: [],
});

it("supersedes an old pending Approval at the start without a feed entry, and still gives one for a new Approval", async () => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-old-approval-"));
    const file = join(dir, "state.db");
    const legacy = new DatabaseSync(file);

    legacy.exec(`
        CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY, created_at TEXT DEFAULT current_timestamp, name TEXT NOT NULL);
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES (14, 'lessons');
        CREATE TABLE tickets (id TEXT PRIMARY KEY, open INTEGER NOT NULL, body TEXT NOT NULL);
        -- The Journal's calls of migration 1; a later migration changes their key.
        CREATE TABLE tool_calls (id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, intent TEXT NOT NULL, outcome TEXT);
        CREATE TABLE approvals (id TEXT PRIMARY KEY, body TEXT NOT NULL, state TEXT NOT NULL);
        CREATE TABLE decisions (id TEXT PRIMARY KEY, thread_key TEXT NOT NULL, body TEXT NOT NULL);
    `);
    legacy
        .prepare("INSERT INTO approvals VALUES (?, ?, 'pending')")
        .run("old-pending", JSON.stringify(request("old-pending")));
    legacy.close();

    const clock = vi.spyOn(Date, "now").mockReturnValue(5000);

    // One process: its start supersedes what waited before, then `work` reads and writes the record.
    const started = <A>(
        work: (log: ApprovalLog["Service"]) => Effect.Effect<A>
    ) =>
        Effect.runPromise(
            Effect.gen(function* () {
                yield* Approvals;

                return yield* work(yield* ApprovalLog);
            }).pipe(
                Effect.provide(
                    Approvals.layer.pipe(
                        Layer.provide(MemoryTimers),
                        Layer.provideMerge(sqliteAt(file))
                    )
                )
            )
        );

    try {
        await started((log) =>
            Effect.gen(function* () {
                const old = yield* log.get("old-pending");

                expect(old?.state).toBe("superseded");
                expect(yield* log.since({ at: 1 }, 200)).toEqual([]);
                expect(old && approvalEntries(old, "Deploy")).toEqual([]);

                yield* log.put(request("new-pending"));
            })
        );

        clock.mockReturnValue(6000);

        await started((log) =>
            Effect.gen(function* () {
                const rows = yield* log.since({ at: 1 }, 200);

                expect(
                    rows.flatMap((row) =>
                        approvalEntries(row, "Deploy").map(
                            (entry) => `${entry.id} ${entry.state}`
                        )
                    )
                ).toEqual([
                    "new-pending:approval:asked asked",
                    "new-pending:approval:answered superseded",
                ]);
            })
        );
    } finally {
        vi.restoreAllMocks();
        rmSync(dir, { recursive: true, force: true });
    }
});
