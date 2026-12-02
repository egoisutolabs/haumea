// Activity pages have the same time and id order in both Store adapters.
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { Store } from "../../src/core/ports.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { activityTicket, decision } from "../support/plugin/activity.ts";

for (const [name, layer] of [
    ["memory", MemoryStore],
    ["sqlite", sqliteAt(":memory:")],
] as const) {
    describe(`${name} activity pages`, () => {
        it("bounds pages and resumes after equal times in id order", async () => {
            await Effect.runPromise(
                Effect.gen(function* () {
                    const store = yield* Store;

                    for (const id of ["z", "a", "\u{10000}", "\uE000"]) {
                        yield* store.saveDecision(decision(id, 1000));
                        yield* store.saveTicket({
                            ...activityTicket(1000),
                            id,
                        });
                    }

                    for (const read of [
                        store.decisionsSince,
                        store.ticketsSince,
                    ]) {
                        const first = yield* read({ at: 1000 }, 2);
                        expect(first.map((row) => row.id)).toEqual(["a", "z"]);
                        const second = yield* read({ at: 1000, id: "z" }, 2);
                        expect(second.map((row) => row.id)).toEqual([
                            "\uE000",
                            "\u{10000}",
                        ]);
                        expect(
                            yield* read({ at: 1000, id: "\u{10000}" }, 2)
                        ).toEqual([]);
                        expect(yield* read({ at: 1000 }, 0)).toEqual([]);
                    }
                }).pipe(Effect.provide(layer))
            );
        });

        it("keeps time ahead of id order across page boundaries", async () => {
            await Effect.runPromise(
                Effect.gen(function* () {
                    const store = yield* Store;
                    yield* store.saveDecision(decision("z", 1000));
                    yield* store.saveDecision(decision("a", 1001));
                    yield* store.saveTicket({
                        ...activityTicket(1000),
                        id: "z",
                    });
                    yield* store.saveTicket({
                        ...activityTicket(1001),
                        id: "a",
                    });

                    for (const read of [
                        store.decisionsSince,
                        store.ticketsSince,
                    ]) {
                        expect(
                            (yield* read({ at: 1000 }, 1)).map((row) => row.id)
                        ).toEqual(["z"]);
                        expect(
                            (yield* read({ at: 1000, id: "z" }, 1)).map(
                                (row) => row.id
                            )
                        ).toEqual(["a"]);
                    }
                }).pipe(Effect.provide(layer))
            );
        });
    });
}
