// The Policy's revisions in the durable state: the newest one is in force, and a stale save stores nothing.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Logger } from "effect";
import { HaumeaConfig } from "../src/app/config.ts";
import {
    ConfiguredPolicy,
    FILE_POLICY_NOT_IN_FORCE,
} from "../src/app/layers.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import {
    MemoryPolicyStore,
    PolicyConflict,
    PolicyStore,
    StoredPolicySource,
} from "../src/core/policy/store.ts";
import { PolicySource } from "../src/core/ports.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";

const first: PolicyConfig = { mode: "off", rules: [], sources: {}, tools: [] };
const second: PolicyConfig = { ...first, mode: "auto" };

const behaviour = Effect.gen(function* () {
    const store = yield* PolicyStore;
    const source = yield* PolicySource;

    expect(yield* store.seed(first)).toBe(true);
    // A state that has a Policy keeps it: the file's Policy does not replace it at the next start.
    expect(yield* store.seed(second)).toBe(false);
    expect(yield* source.current).toEqual(first);

    const saved = yield* store.save(second, 1, "operator");

    expect(saved.revision).toBe(2);
    // Every part reads the new Policy at its next read.
    expect(yield* source.current).toEqual(second);

    const stale = yield* Effect.flip(store.save(first, 1, "operator"));

    expect(stale).toBeInstanceOf(PolicyConflict);
    expect(stale.current).toBe(2);
    expect((yield* store.current).revision).toBe(2);
    expect((yield* store.history).map((entry) => entry.by)).toEqual([
        "operator",
        "config file",
    ]);
});

describe("the Policy store", () => {
    it.effect("in memory", () =>
        behaviour.pipe(
            Effect.provide(
                StoredPolicySource.pipe(Layer.provideMerge(MemoryPolicyStore))
            )
        )
    );

    it.effect("on SQLite, and after the process starts again", () =>
        Effect.gen(function* () {
            const file = join(mkdtempSync(join(tmpdir(), "haumea-")), "p.db");

            const state = () =>
                StoredPolicySource.pipe(Layer.provideMerge(sqliteAt(file)));

            yield* behaviour.pipe(Effect.provide(state()));

            // A new process on the same file: revision 2 is still in force, and the seed changes nothing.
            yield* Effect.gen(function* () {
                const store = yield* PolicyStore;

                expect(yield* store.seed(first)).toBe(false);
                expect(yield* store.current).toMatchObject({
                    revision: 2,
                    policy: second,
                });
            }).pipe(Effect.provide(state()));
        })
    );
});

describe("the config file's Policy at a start", () => {
    /** Start on a state, with `policy` in the config file. Answers the warnings of that start. */
    const start = (policy: PolicyConfig, state: Layer.Layer<PolicyStore>) =>
        Effect.gen(function* () {
            const warned: Array<unknown> = [];

            // SAFETY: the layer reads only `policy` of the config.
            const config = { policy } as typeof HaumeaConfig.Service;

            yield* Layer.build(
                ConfiguredPolicy.pipe(
                    Layer.provide(Layer.succeed(HaumeaConfig, config)),
                    Layer.provide(state)
                )
            ).pipe(
                Effect.provide(
                    Logger.layer([
                        Logger.make(({ message, logLevel }) => {
                            if (logLevel === "Warn") warned.push(message);
                        }),
                    ])
                )
            );

            return warned.flat();
        });

    it.effect(
        "warns with the two commands that end it when the file was edited, and not when only the commands changed the Policy",
        () =>
            Effect.gen(function* () {
                const context = yield* Layer.build(MemoryPolicyStore);
                const state = Layer.succeedContext(context);

                const store = yield* PolicyStore.pipe(
                    Effect.provideContext(context)
                );

                // The first start stores the file's Policy; the next one has nothing to say.
                expect(yield* start(first, state)).toEqual([]);
                expect(yield* start(first, state)).toEqual([]);

                // A command saved a revision: the file still holds revision 1, which nobody edited.
                yield* store.save(second, 1, "operator (haumea command)");
                expect(yield* start(first, state)).toEqual([]);

                // A person edited the file: it is no revision of the state.
                const warned = yield* start(
                    { ...first, mode: "observe" },
                    state
                );

                expect(warned[0]).toBe(FILE_POLICY_NOT_IN_FORCE);
                expect(FILE_POLICY_NOT_IN_FORCE).toContain(
                    "haumea policy import"
                );
                expect(FILE_POLICY_NOT_IN_FORCE).toContain(
                    "haumea policy export"
                );
                expect(warned[1]).toMatchObject({ revision: 2 });
                expect((yield* store.current).policy).toEqual(second);
            })
    );
});
