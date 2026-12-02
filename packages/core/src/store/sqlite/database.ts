// The SQLite database of haumea: the file, the client and the migrations.
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SqliteClient, SqliteMigrator } from "@effect/sql-sqlite-node";

/**
 * Approvals get the time they were asked and the time they ended; an old row keeps 0 and never reaches a feed.
 * A Ticket's activity time now also covers its opening and its calls with an unknown outcome.
 */
export const activityKinds = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`ALTER TABLE approvals ADD COLUMN asked_at INTEGER NOT NULL DEFAULT 0`;
    yield* sql`ALTER TABLE approvals ADD COLUMN settled_at INTEGER`;
    yield* sql`ALTER TABLE approvals ADD COLUMN activity_at INTEGER NOT NULL DEFAULT 0`;
    yield* sql`CREATE INDEX approvals_activity ON approvals (activity_at, id)`;
    yield* sql`UPDATE tickets SET activity_at = MAX(
        activity_at,
        COALESCE(CAST(ROUND(unixepoch(json_extract(body, '$.assignments[0].createdAt'), 'subsec') * 1000) AS INTEGER), 0),
        COALESCE((SELECT MAX(CAST(ROUND(unixepoch(json_extract(value, '$.at'), 'subsec') * 1000) AS INTEGER)) FROM json_each(tickets.body, '$.uncertain')), 0))`;
});

/**
 * A tool call is a call of its Ticket: the key of `tool_calls` becomes `(ticket_id, id)`. The key was the id
 * alone, which is the id a model provider sent: two Tickets, or two turns of one, could get the same id, and the
 * second intent was dropped without a word. The migrator runs this rebuild atomically; every row is kept, in the
 * order it was written (`seq` takes the old `rowid`, which `unfinished` and `callsOfTool` order by).
 */
export const toolCallsByTicket = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`CREATE TABLE tool_calls_by_ticket (seq INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id TEXT NOT NULL, id TEXT NOT NULL, intent TEXT NOT NULL, outcome TEXT, UNIQUE (ticket_id, id))`;

    // Every database of haumea has the table (`0001_haumea`); a partial one, as a test builds, gets the new one.
    const old =
        yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tool_calls'`;

    if (old.length > 0) {
        yield* sql`INSERT INTO tool_calls_by_ticket (seq, ticket_id, id, intent, outcome)
            SELECT rowid, ticket_id, id, intent, outcome FROM tool_calls ORDER BY rowid`;
        yield* sql`DROP TABLE tool_calls`;
    }

    yield* sql`ALTER TABLE tool_calls_by_ticket RENAME TO tool_calls`;
});

const migrations = {
    "0001_haumea": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // Domain records: one JSON document per row, decoded with its Schema on read.
        yield* sql`CREATE TABLE triggers (id TEXT PRIMARY KEY, body TEXT NOT NULL)`;
        yield* sql`CREATE TABLE threads (key TEXT PRIMARY KEY, body TEXT NOT NULL)`;
        yield* sql`CREATE TABLE tickets (id TEXT PRIMARY KEY, open INTEGER NOT NULL, body TEXT NOT NULL)`;
        yield* sql`CREATE TABLE decisions (id TEXT PRIMARY KEY, thread_key TEXT NOT NULL, body TEXT NOT NULL)`;
        yield* sql`CREATE INDEX decisions_thread ON decisions (thread_key)`;

        // The Journal: transcripts, tool-call intents and outcomes, and the inbox of each Ticket.
        yield* sql`CREATE TABLE transcript (ticket_id TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (ticket_id, seq))`;
        yield* sql`CREATE TABLE tool_calls (id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, intent TEXT NOT NULL, outcome TEXT)`;
        yield* sql`CREATE INDEX tool_calls_ticket ON tool_calls (ticket_id)`;
        yield* sql`CREATE TABLE inbox (ticket_id TEXT NOT NULL, input_id TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, taken INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (ticket_id, input_id))`;

        // Durable timers.
        yield* sql`CREATE TABLE timers (id TEXT PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL, payload TEXT NOT NULL)`;
        yield* sql`CREATE INDEX timers_at ON timers (at)`;
    }),
    "0002_eval_queue": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // A Thread is active while Triggers wait for its Eval, or its Eval runs.
        yield* sql`ALTER TABLE threads ADD COLUMN active INTEGER NOT NULL DEFAULT 0`;
        yield* sql`CREATE INDEX threads_active ON threads (active)`;
    }),
    "0003_transcript_checkpoint": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // The context a transcript starts from after a compaction. `after_seq` is the last raw message it covers.
        yield* sql`CREATE TABLE transcript_checkpoint (ticket_id TEXT PRIMARY KEY, after_seq INTEGER NOT NULL, body TEXT NOT NULL)`;
    }),
    "0004_dispositions": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // Which Tickets own a person's message, and which handed it back.
        yield* sql`CREATE TABLE dispositions (trigger_id TEXT PRIMARY KEY, body TEXT NOT NULL)`;
    }),
    "0005_runs": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // Not used any more: the current Assignment of a Ticket records whether its run was active.
        yield* sql`CREATE TABLE runs (ticket_id TEXT PRIMARY KEY)`;
    }),
    "0006_outbox": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // Each outbound Channel message, stored before it goes out. `state` is pending, delivered or abandoned.
        yield* sql`CREATE TABLE outbox (id TEXT PRIMARY KEY, body TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL, next_at INTEGER NOT NULL, error TEXT)`;
        yield* sql`CREATE INDEX outbox_due ON outbox (state, next_at)`;
    }),
    "0007_effects": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // Durable effects (dsh-superagent's effect table): stored in a decision's transaction, run after it.
        yield* sql`CREATE TABLE effect (kind TEXT NOT NULL, key TEXT NOT NULL, payload TEXT NOT NULL, seq INTEGER NOT NULL, generation INTEGER NOT NULL, attempts INTEGER NOT NULL, due INTEGER NOT NULL, error TEXT NOT NULL, PRIMARY KEY (kind, key))`;
        yield* sql`CREATE INDEX effect_order ON effect (kind, seq)`;
    }),
    "0008_approvals": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // Each Approval request and its state: pending, approve, deny, expired or superseded.
        yield* sql`CREATE TABLE approvals (id TEXT PRIMARY KEY, body TEXT NOT NULL, state TEXT NOT NULL)`;
    }),
    "0009_effect_identity": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // Keep committed insertion identities after deletion, including when the queue becomes empty.
        // The migrator runs this rebuild atomically; existing order, generations and retry state survive.
        yield* sql`CREATE TABLE effect_with_identity (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, key TEXT NOT NULL, payload TEXT NOT NULL, generation INTEGER NOT NULL, attempts INTEGER NOT NULL, due INTEGER NOT NULL, error TEXT NOT NULL, UNIQUE (kind, key))`;
        yield* sql`INSERT INTO effect_with_identity (seq, kind, key, payload, generation, attempts, due, error)
            SELECT seq, kind, key, payload, generation, attempts, due, error FROM effect ORDER BY seq`;
        yield* sql`DROP TABLE effect`;
        yield* sql`ALTER TABLE effect_with_identity RENAME TO effect`;
        yield* sql`CREATE INDEX effect_order ON effect (kind, seq)`;
    }),
    "0010_outbox_time": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // When each outbound message was stored, so a conversation shows its messages in the order of time.
        yield* sql`ALTER TABLE outbox ADD COLUMN at INTEGER NOT NULL DEFAULT 0`;
    }),
    "0011_policy": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // Each saved Policy as a full snapshot. The newest revision is the Policy in force; none is ever removed.
        yield* sql`CREATE TABLE policy_revision (revision INTEGER PRIMARY KEY, version TEXT NOT NULL, saved_by TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)`;
    }),
    "0012_open_tickets": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // The passes read the open Tickets each minute: they must not read every Ticket that ever ended.
        yield* sql`CREATE INDEX tickets_open ON tickets (open)`;
    }),
    "0013_drop_runs": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // Unused since the current Assignment records whether a run was active (migration `0005_runs`).
        yield* sql`DROP TABLE IF EXISTS runs`;
    }),
    "0014_lessons": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        // What haumea keeps from one Ticket for the Tickets after it: one JSON document per row.
        yield* sql`CREATE TABLE lesson (id TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL)`;
    }),
    "0015_activity_times": Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`ALTER TABLE decisions ADD COLUMN activity_at INTEGER NOT NULL DEFAULT 0`;
        yield* sql`ALTER TABLE tickets ADD COLUMN activity_at INTEGER NOT NULL DEFAULT 0`;
        yield* sql`UPDATE decisions SET activity_at = COALESCE(CAST(ROUND(unixepoch(json_extract(body, '$.at'), 'subsec') * 1000) AS INTEGER), 0)`;
        yield* sql`UPDATE tickets SET activity_at = MAX(
            COALESCE(CAST(ROUND(unixepoch(json_extract(body, '$.ended.at'), 'subsec') * 1000) AS INTEGER), 0),
            COALESCE((SELECT MAX(CAST(ROUND(unixepoch(json_extract(value, '$.at'), 'subsec') * 1000) AS INTEGER)) FROM json_each(tickets.body, '$.reports')), 0))`;
        yield* sql`CREATE INDEX decisions_activity ON decisions (activity_at, id)`;
        yield* sql`CREATE INDEX tickets_activity ON tickets (activity_at, id)`;
    }),
    "0016_activity_kinds": activityKinds,
    "0017_tool_calls_by_ticket": toolCallsByTicket,
};

/** The SQLite client on one file, with every migration applied. */
export const databaseAt = (filename: string) => {
    if (filename !== ":memory:")
        mkdirSync(dirname(filename), { recursive: true });

    const client = SqliteClient.layer({ filename });

    const migrator = SqliteMigrator.layer({
        loader: SqliteMigrator.fromRecord(migrations),
    });

    return migrator.pipe(Layer.provideMerge(client));
};
