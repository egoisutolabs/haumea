// The Policy's revisions on SQLite: one row per save, never changed or removed.
import { Clock, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { PolicyConfig, policyVersion } from "../../core/policy/config.ts";
import {
    HISTORY_SHOWN,
    PolicyConflict,
    PolicyStore,
    SEED,
    type StoredPolicy,
} from "../../core/policy/store.ts";

const PolicyJson = Schema.fromJsonString(PolicyConfig);

const Rows = Schema.Array(
    Schema.Struct({
        revision: Schema.Number,
        version: Schema.String,
        saved_by: Schema.String,
        at: Schema.Number,
        body: Schema.String,
    })
);

export const SqlitePolicyStore = Layer.effect(
    PolicyStore,
    Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const newest = (limit: number) =>
            sql`SELECT revision, version, saved_by, at, body FROM policy_revision ORDER BY revision DESC LIMIT ${limit}`.pipe(
                Effect.flatMap(Schema.decodeUnknownEffect(Rows)),
                Effect.flatMap(
                    Effect.forEach((row) =>
                        Effect.map(
                            Schema.decodeEffect(PolicyJson)(row.body),
                            (policy): StoredPolicy => ({
                                revision: row.revision,
                                version: row.version,
                                by: row.saved_by,
                                at: row.at,
                                policy,
                            })
                        )
                    )
                ),
                Effect.orDie
            );

        const insert = (policy: PolicyConfig, revision: number, by: string) =>
            Effect.gen(function* () {
                const saved = {
                    revision,
                    version: policyVersion(policy),
                    by,
                    at: yield* Clock.currentTimeMillis,
                };

                const body = yield* Schema.encodeEffect(PolicyJson)(policy);

                yield* sql`INSERT INTO policy_revision (revision, version, saved_by, at, body) VALUES (${revision}, ${saved.version}, ${by}, ${saved.at}, ${body})`;

                return saved;
            }).pipe(Effect.orDie);

        const latest = Effect.map(newest(1), (rows) => rows[0]);

        return {
            current: Effect.flatMap(latest, (found) =>
                found === undefined
                    ? Effect.die(new Error("No Policy is stored."))
                    : Effect.succeed(found)
            ),
            seed: (policy) =>
                Effect.gen(function* () {
                    if ((yield* latest) !== undefined) return false;

                    yield* insert(policy, 1, SEED);

                    return true;
                }).pipe(sql.withTransaction, Effect.orDie),
            // The check and the write are one transaction, so two saves against one revision cannot both pass.
            save: (policy, base, by) =>
                Effect.gen(function* () {
                    const current = (yield* latest)?.revision ?? 0;

                    if (current !== base)
                        return yield* new PolicyConflict({ current });

                    return yield* insert(policy, base + 1, by);
                }).pipe(
                    sql.withTransaction,
                    Effect.catchTag("SqlError", Effect.die)
                ),
            history: newest(HISTORY_SHOWN),
        };
    })
);
