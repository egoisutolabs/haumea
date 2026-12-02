// The key of the Journal's tool calls changed from the call id to the Ticket and the call id (migration 17). A
// state file written before it still opens: every call is found under its Ticket, in the order it was written, and
// the id of one Ticket's call is free for another Ticket.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { Journal } from "../../src/agent/journal.ts";
import { textOutput } from "../../src/agent/tool.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";

const intent = (id: string, ticketId: string, tool: string, at: number) => ({
    id,
    ticketId,
    tool,
    args: { n: at },
    replay: "unsafe" as const,
    at,
});

it("opens a state file of before the change of the tool calls' key, and finds its rows", async () => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-tool-calls-"));
    const file = join(dir, "state.db");
    const legacy = new DatabaseSync(file);

    // A database at migration 16, with the tables the later migrations change.
    legacy.exec(`
        CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY, created_at TEXT DEFAULT current_timestamp, name TEXT NOT NULL);
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES (16, 'activity_kinds');
        CREATE TABLE tool_calls (id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, intent TEXT NOT NULL, outcome TEXT);
        CREATE INDEX tool_calls_ticket ON tool_calls (ticket_id);
        CREATE TABLE transcript (ticket_id TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (ticket_id, seq));
        CREATE TABLE transcript_checkpoint (ticket_id TEXT PRIMARY KEY, after_seq INTEGER NOT NULL, body TEXT NOT NULL);
        CREATE TABLE inbox (ticket_id TEXT NOT NULL, input_id TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, taken INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (ticket_id, input_id));
    `);

    const insert = legacy.prepare(
        "INSERT INTO tool_calls (id, ticket_id, intent, outcome) VALUES (?, ?, ?, ?)"
    );

    // Written in this order: a finished call, a cut write, and another Ticket's calls between them.
    insert.run(
        "z-first",
        "k-1",
        JSON.stringify(intent("z-first", "k-1", "deploy_start", 1)),
        JSON.stringify(textOutput("started"))
    );
    insert.run(
        "call_0",
        "k-2",
        JSON.stringify(intent("call_0", "k-2", "jira_create_issue", 2)),
        JSON.stringify(textOutput("created"))
    );
    insert.run(
        "m-cut",
        "k-1",
        JSON.stringify(intent("m-cut", "k-1", "deploy_start", 3)),
        null
    );
    insert.run(
        "a-cut",
        "k-1",
        JSON.stringify(intent("a-cut", "k-1", "deploy_start", 4)),
        null
    );
    legacy.close();

    const opened = <A>(
        work: (journal: Journal["Service"]) => Effect.Effect<A>
    ) =>
        Effect.runPromise(
            Effect.flatMap(Journal, work).pipe(Effect.provide(sqliteAt(file)))
        );

    try {
        await opened((journal) =>
            Effect.gen(function* () {
                // Every row is found under its Ticket, with its intent and its outcome.
                expect(yield* journal.intent("k-1", "z-first")).toEqual(
                    intent("z-first", "k-1", "deploy_start", 1)
                );
                expect((yield* journal.outcome("k-1", "z-first"))?.text).toBe(
                    "started"
                );
                expect((yield* journal.outcome("k-2", "call_0"))?.text).toBe(
                    "created"
                );
                expect(yield* journal.used("k-1")).toBe(true);

                // The cut calls of a Ticket come in the order they were written, not in the order of their ids.
                expect(
                    (yield* journal.unfinished("k-1")).map((call) => call.id)
                ).toEqual(["m-cut", "a-cut"]);
                expect(
                    (yield* journal.callsOfTool("deploy_start", 0)).map(
                        (call) => call.id
                    )
                ).toEqual(["z-first", "m-cut", "a-cut"]);

                // The id of another Ticket's call is free for this one, and the old row is not touched.
                yield* journal.begin(
                    intent("call_0", "k-1", "deploy_start", 5)
                );
                expect(
                    (yield* journal.unfinished("k-1")).map((call) => call.id)
                ).toEqual(["m-cut", "a-cut", "call_0"]);
                expect((yield* journal.outcome("k-2", "call_0"))?.text).toBe(
                    "created"
                );

                // A cut call of before gets its outcome as any other.
                yield* journal.finish("m-cut", textOutput("checked"), "k-1");
                expect((yield* journal.outcome("k-1", "m-cut"))?.text).toBe(
                    "checked"
                );
            })
        );

        // The file opens a second time: the migration ran one time, and what was written since is there.
        await opened((journal) =>
            Effect.gen(function* () {
                expect(
                    (yield* journal.unfinished("k-1")).map((call) => call.id)
                ).toEqual(["a-cut", "call_0"]);
            })
        );

        const upgraded = new DatabaseSync(file);

        expect(
            upgraded
                .prepare(
                    "SELECT name FROM effect_sql_migrations ORDER BY migration_id DESC LIMIT 1"
                )
                .get()
        ).toEqual({ name: "tool_calls_by_ticket" });
        expect(
            upgraded
                .prepare("SELECT ticket_id, id FROM tool_calls ORDER BY seq")
                .all()
        ).toEqual([
            { ticket_id: "k-1", id: "z-first" },
            { ticket_id: "k-2", id: "call_0" },
            { ticket_id: "k-1", id: "m-cut" },
            { ticket_id: "k-1", id: "a-cut" },
            { ticket_id: "k-1", id: "call_0" },
        ]);
        upgraded.close();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
