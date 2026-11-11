// The durable state of haumea: Store, Journal, Timers, outbox receipts, effects, the Policy's revisions and the Lessons, on one
// SQLite database.
import { Layer } from "effect";
import type { SqlClient } from "effect/sql";
import { databaseAt } from "./database.ts";
import { SqliteApprovalLog } from "./approvals.ts";
import { SqliteEffects } from "./effects.ts";
import { SqliteJournal } from "./journal.ts";
import { SqliteLessons } from "./lessons.ts";
import { SqliteReceipts } from "./outbox.ts";
import { SqlitePolicyStore } from "./policy.ts";
import { SqliteStore } from "./store.ts";
import { SqliteTimers } from "./timers.ts";

const Adapters = Layer.mergeAll(
    SqliteStore,
    SqliteJournal,
    SqliteTimers,
    SqliteReceipts,
    SqliteEffects,
    SqliteApprovalLog,
    SqlitePolicyStore,
    SqliteLessons
);

/** The Store, the Journal, the Timers, the outbox receipts and the effect queue on a database that is given. */
export const sqliteOn = <E, R>(
    database: Layer.Layer<SqlClient.SqlClient, E, R>
) => Adapters.pipe(Layer.provide(database));

/** The same on one database file, such as `:memory:` for tests. */
export const sqliteAt = (filename: string) => sqliteOn(databaseAt(filename));
