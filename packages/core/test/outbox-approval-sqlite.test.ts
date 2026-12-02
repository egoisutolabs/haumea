// The tool and the summary of an approval message on SQLite: they are stored with the message and come back after
// the database is opened again, and a message that was stored before they existed still decodes (no migration:
// the stored body is JSON, and the two fields are optional).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { expect, it, onTestFinished } from "vitest";
import { Receipts } from "../src/core/outbox.ts";
import type { OutboundMessage } from "../src/core/ports.ts";
import { databaseAt } from "../src/store/sqlite/database.ts";
import { sqliteOn } from "../src/store/sqlite/live.ts";

const card: OutboundMessage = {
    id: "T1:call-1:0",
    channel: { source: "team", address: "c1" },
    text: "Approval needed for **Restart checkout**: `restart` with service=checkout.",
    purpose: "approval",
    ticketId: "T1",
    approvalId: "T1:call-1",
    approval: { tool: "restart", summary: "service=checkout" },
};

it("keeps the tool and the summary of an approval across a restart, and reads a message stored without them", async () => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-outbox-approval-"));

    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));

    const database = databaseAt(join(directory, "haumea.db"));

    const on = <A, E>(
        body: Effect.Effect<A, E, Receipts | SqlClient.SqlClient>
    ) =>
        Effect.runPromise(
            body.pipe(
                Effect.provide(sqliteOn(database)),
                Effect.provide(database)
            )
        );

    await on(
        Effect.gen(function* () {
            const receipts = yield* Receipts;
            const sql = yield* SqlClient.SqlClient;

            expect(yield* receipts.put(card)).toBe(true);

            // The body of a message as an earlier haumea wrote it: no `approval`.
            const { approval: _later, ...older } = {
                ...card,
                id: "T1:call-0:0",
                approvalId: "T1:call-0",
            };

            yield* sql`INSERT INTO outbox (id, body, state, attempts, next_at, at) VALUES (${older.id}, ${JSON.stringify(older)}, 'pending', 0, 0, 1)`;
        })
    );

    // Another process on the same file.
    const read = await on(
        Effect.gen(function* () {
            const receipts = yield* Receipts;

            return [
                (yield* receipts.get("T1:call-1:0"))?.message,
                (yield* receipts.get("T1:call-0:0"))?.message,
            ];
        })
    );

    expect(read[0]).toEqual(card);
    expect(read[1]).toMatchObject({ approvalId: "T1:call-0" });
    expect(read[1]).not.toHaveProperty("approval");
});
