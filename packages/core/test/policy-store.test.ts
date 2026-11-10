// The Policy's revisions in the durable state: the newest one is in force, and a stale save stores nothing.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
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
