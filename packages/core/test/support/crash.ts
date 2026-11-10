// A SQLite state that stops like a process that dies at one of its commits. INVARIANTS.md asks for this test of
// every transition: "interrupt execution immediately before and after its commit, restart, and verify that work is
// neither lost nor silently repeated."
import { Context, Deferred, Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { databaseAt } from "../../src/store/sqlite/database.ts";
import { sqliteOn } from "../../src/store/sqlite/live.ts";

/** Where the process dies: at its `commit`-th transaction, before it runs or after it committed. */
export interface CrashPoint {
    readonly commit: number;
    readonly when: "before" | "after";
}

/** What a run on a crashing state did. `crashed` is done when the crash point was reached. */
export interface CrashRun {
    /** The transactions that committed. */
    commits: number;
    readonly crashed: Deferred.Deferred<void>;
}

/** True inside a transaction: a transaction that another one contains is not a commit of its own. */
const Inside = Context.Reference<boolean>("test/InsideTransaction", {
    defaultValue: () => false,
});

/** What every call to the state gets once the process is dead. No code path handles it as a normal failure. */
const DEAD = "the process is dead: nothing reads or writes the state any more";

/**
 * The state on `file`, as `sqliteAt` gives it, that counts its commits in `run`. With a `point`, the process is
 * dead from that commit on: the commit before it stands, the one after it never starts, and every later read or
 * write of the state ends its caller with a defect. The test then closes the scope, as the operating system would
 * end the process. (A defect, not a wait that never ends: a wait inside a region that cannot be interrupted would
 * keep the scope from closing.)
 */
export const crashingSqlite = (
    file: string,
    run: CrashRun,
    point?: CrashPoint
) => {
    let dead = false;

    const die = Effect.suspend(() => {
        dead = true;

        return Deferred.succeed(run.crashed, undefined).pipe(
            Effect.andThen(Effect.die(DEAD))
        );
    });

    // One commit: a transaction, or a single write outside of one (SQLite commits it by itself).
    const commit = <A, E, R>(write: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
            if (dead) return yield* Effect.die(DEAD);

            if (yield* Inside) return yield* write;

            if (point?.when === "before" && run.commits + 1 === point.commit)
                return yield* die;

            const result = yield* Effect.provideService(write, Inside, true);

            run.commits += 1;

            if (point?.when === "after" && run.commits === point.commit)
                return yield* die;

            return result;
        });

    const writes = (strings: TemplateStringsArray): boolean =>
        /^\s*(INSERT|UPDATE|DELETE)\b/i.test(strings[0] ?? "");

    const counting = Layer.effect(
        SqlClient.SqlClient,
        Effect.map(SqlClient.SqlClient, (sql) => {
            const withTransaction: SqlClient.SqlClient["withTransaction"] = (
                work
            ) => commit(sql.withTransaction(work));

            // The adapters write each statement as a tagged template of the client.
            const statement = (
                strings: TemplateStringsArray,
                ...values: ReadonlyArray<never>
            ) => {
                if (dead) return Effect.die(DEAD);

                const made = sql(strings, ...values);

                return writes(strings) ? commit(made) : made;
            };

            // The client is a function with properties: a statement (a call of it) and a transaction are
            // stopped once the process is dead, and a write is a commit; everything else goes to it as it is.
            return new Proxy(sql, {
                apply: (
                    _target,
                    _self,
                    args: [TemplateStringsArray, ...ReadonlyArray<never>]
                ) => statement(...args),
                get: (target, property: keyof SqlClient.SqlClient) =>
                    property === "withTransaction"
                        ? withTransaction
                        : target[property],
            });
        })
    ).pipe(Layer.provide(databaseAt(file)));

    return sqliteOn(counting);
};
