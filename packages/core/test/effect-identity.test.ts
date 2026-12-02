// Durable identity across the legacy schema migration, rollback and database reopening.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { EffectQueue, PARKED } from "../src/core/effects.ts";
import { Store } from "../src/core/ports.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";

it("migrates queued state intact and never reuses a committed identity after reopening an empty queue", async () => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-effect-identity-"));
    const file = join(dir, "state.db");
    const legacy = new DatabaseSync(file);

    // Version 8's effect schema, with a hole in the insertion sequence and a parked row.
    legacy.exec(`
        CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY, created_at TEXT DEFAULT current_timestamp, name TEXT NOT NULL);
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES (8, 'approvals');
        -- A database at migration 8 has the outbox of migration 6; a later migration adds a column to it.
        CREATE TABLE outbox (id TEXT PRIMARY KEY, body TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL, next_at INTEGER NOT NULL, error TEXT);
        CREATE TABLE tickets (id TEXT PRIMARY KEY, open INTEGER NOT NULL, body TEXT NOT NULL);
        -- The Journal's calls of migration 1; a later migration changes their key.
        CREATE TABLE tool_calls (id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, intent TEXT NOT NULL, outcome TEXT);
        CREATE TABLE approvals (id TEXT PRIMARY KEY, body TEXT NOT NULL, state TEXT NOT NULL);
        CREATE TABLE decisions (id TEXT PRIMARY KEY, thread_key TEXT NOT NULL, body TEXT NOT NULL);
        CREATE TABLE effect (kind TEXT NOT NULL, key TEXT NOT NULL, payload TEXT NOT NULL, seq INTEGER NOT NULL, generation INTEGER NOT NULL, attempts INTEGER NOT NULL, due INTEGER NOT NULL, error TEXT NOT NULL, PRIMARY KEY (kind, key));
        CREATE INDEX effect_order ON effect (kind, seq);
        INSERT INTO effect VALUES ('work', 'first', 'retry me', 7, 3, 2, 0, 'failure');
    `);
    legacy
        .prepare(
            "INSERT INTO effect VALUES ('work', 'last', 'parked', 41, 4, 5, ?, 'refused')"
        )
        .run(PARKED);
    const original = legacy.prepare("SELECT * FROM effect ORDER BY seq").all();

    legacy.close();

    try {
        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const queue = yield* EffectQueue;

                    expect(yield* queue.parked("work")).toEqual(["last"]);
                    expect(
                        (yield* queue.rows("work", 10)).map((row) => row.key)
                    ).toEqual(["first"]);
                }).pipe(Effect.provide(sqliteAt(file)))
            )
        );

        const migrated = new DatabaseSync(file);

        try {
            expect(
                migrated.prepare("SELECT * FROM effect ORDER BY seq").all()
            ).toEqual(original);
        } finally {
            migrated.close();
        }

        const captured = await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const queue = yield* EffectQueue;

                    yield* queue.enqueue("work", "last", "updated");
                    const rows = yield* queue.rows("work", 10);
                    const last = rows[1];

                    if (last === undefined)
                        throw new Error("Missing updated row");

                    expect(rows.map((row) => row.key)).toEqual([
                        "first",
                        "last",
                    ]);
                    expect(last).toMatchObject({
                        seq: 41,
                        generation: 5,
                        attempts: 0,
                        payload: "updated",
                    });
                    yield* queue.enqueue("work", "new", "new insertion");
                    const newest = (yield* queue.rows("work", 10))[2];

                    if (newest === undefined)
                        throw new Error("Missing new insertion");

                    expect(newest.seq).toBeGreaterThan(last.seq);

                    for (const row of yield* queue.rows("work", 10))
                        yield* queue.complete(row);

                    return newest;
                }).pipe(Effect.provide(sqliteAt(file)))
            )
        );

        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const queue = yield* EffectQueue;

                    yield* queue.enqueue(
                        "work",
                        captured.key,
                        "replacement after reopen"
                    );
                    const replacement = (yield* queue.rows("work", 10))[0];

                    if (replacement === undefined)
                        throw new Error("Missing replacement");

                    expect(replacement.seq).toBeGreaterThan(captured.seq);
                    yield* queue.complete(captured);
                    yield* queue.reschedule(captured, 0, "stale failure");
                    expect(yield* queue.rows("work", 10)).toEqual([
                        replacement,
                    ]);
                }).pipe(Effect.provide(sqliteAt(file)))
            )
        );
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

it.effect(
    "rolls back replacement with its command without weakening the surviving identity",
    () =>
        Effect.gen(function* () {
            const queue = yield* EffectQueue;
            const store = yield* Store;

            yield* queue.enqueue("work", "a", "original");
            const original = (yield* queue.rows("work", 1))[0];

            if (original === undefined) throw new Error("Missing original");

            yield* store
                .transact(
                    Effect.gen(function* () {
                        yield* queue.cancel("work", "a");
                        yield* queue.enqueue("work", "a", "rolled back");

                        return yield* Effect.fail("abort command");
                    })
                )
                .pipe(Effect.exit);
            expect(yield* queue.rows("work", 1)).toEqual([original]);
            yield* store.transact(
                Effect.gen(function* () {
                    yield* queue.cancel("work", "a");
                    yield* queue.enqueue("work", "a", "committed");
                })
            );
            const replacement = (yield* queue.rows("work", 1))[0];

            expect(replacement?.seq).toBeGreaterThan(original.seq);
            yield* queue.complete(original);
            expect(yield* queue.rows("work", 1)).toEqual([replacement]);
        }).pipe(Effect.provide(sqliteAt(":memory:")))
);
