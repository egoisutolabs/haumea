// Where the Policy lives (dsh `app/settings.ts`, `app/versions.ts`): in the durable state, as full snapshots that are
// never changed or removed. The newest revision is the Policy in force. The config file's `policy` is only the first
// revision of a new state; after that a person saves a new one from the dashboard, and it holds at once.
import { Clock, Context, Data, Effect, Layer, Ref } from "effect";
import { PolicySource } from "../ports.ts";
import { policyVersion, type PolicyConfig } from "./config.ts";

/** One saved revision: its number, the version its Mandates record, who saved it and when (epoch milliseconds). */
export interface PolicyRevision {
    readonly revision: number;
    readonly version: string;
    readonly by: string;
    readonly at: number;
}

export interface StoredPolicy extends PolicyRevision {
    readonly policy: PolicyConfig;
}

/** A save made against a revision that is not the newest: another save came first. */
export class PolicyConflict extends Data.TaggedError("PolicyConflict")<{
    readonly current: number;
}> {}

/** Who saved the first revision: the config file. */
export const SEED = "config file";

/** How many revisions the history answers. */
export const HISTORY_SHOWN = 30;

export class PolicyStore extends Context.Service<
    PolicyStore,
    {
        /** The Policy in force: the newest revision. It dies when no revision is stored (`seed` runs at start). */
        readonly current: Effect.Effect<StoredPolicy>;
        /** Store `policy` as revision 1 when no revision is stored. Answers `true` when it stored it. */
        readonly seed: (policy: PolicyConfig) => Effect.Effect<boolean>;
        /**
         * Store `policy` as the next revision. `base` is the revision the person changed: when it is not the
         * newest, nothing is stored. Inside `Store.transact` the save is part of that transaction.
         */
        readonly save: (
            policy: PolicyConfig,
            base: number,
            by: string
        ) => Effect.Effect<PolicyRevision, PolicyConflict>;
        /** The newest revisions with their Policy, newest first, at most `HISTORY_SHOWN`. */
        readonly history: Effect.Effect<ReadonlyArray<StoredPolicy>>;
    }
>()("haumea/PolicyStore") {}

const entry = (
    policy: PolicyConfig,
    revision: number,
    by: string,
    at: number
): StoredPolicy => ({
    revision,
    version: policyVersion(policy),
    by,
    at,
    policy,
});

/** The revisions in memory, for tests and local runs. */
export const MemoryPolicyStore = Layer.effect(
    PolicyStore,
    Effect.gen(function* () {
        const revisions = yield* Ref.make<ReadonlyArray<StoredPolicy>>([]);

        const newest = Effect.map(Ref.get(revisions), (all) => all.at(-1));

        return {
            current: Effect.flatMap(newest, (found) =>
                found === undefined
                    ? Effect.die(new Error("No Policy is stored."))
                    : Effect.succeed(found)
            ),
            seed: (policy) =>
                Effect.gen(function* () {
                    if ((yield* newest) !== undefined) return false;

                    const at = yield* Clock.currentTimeMillis;

                    yield* Ref.set(revisions, [entry(policy, 1, SEED, at)]);

                    return true;
                }),
            save: (policy, base, by) =>
                Effect.gen(function* () {
                    const current = (yield* newest)?.revision ?? 0;

                    if (current !== base)
                        return yield* new PolicyConflict({ current });

                    const saved = entry(
                        policy,
                        base + 1,
                        by,
                        yield* Clock.currentTimeMillis
                    );

                    yield* Ref.update(revisions, (all) => [...all, saved]);

                    return saved;
                }),
            history: Effect.map(Ref.get(revisions), (all) =>
                all.slice(-HISTORY_SHOWN).reverse()
            ),
        };
    })
);

/** The Policy every part reads: the newest revision of the store, so a save holds for the next read. */
export const StoredPolicySource = Layer.effect(
    PolicySource,
    Effect.gen(function* () {
        const store = yield* PolicyStore;

        return {
            current: Effect.map(store.current, (stored) => stored.policy),
        };
    })
);
