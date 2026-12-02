// Restart transfers cut calls before either execution effect runs, on both stores.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { unansweredCalls } from "../../src/agent/loop.ts";
import { HALT, LAUNCH } from "../../src/executor/queued.ts";
import { message, policy, process } from "../support/process.ts";
import {
    recoveryTool,
    restartStorage,
    runExecution,
    seedCut,
} from "../support/restart-effects.ts";

const cases = (["memory", "sqlite"] as const).flatMap((storage) =>
    [HALT, LAUNCH].flatMap((first) =>
        [false, true].flatMap((inner) =>
            (["read", "write", "done", "not done", "unknown"] as const).map(
                (kind) => ({ storage, first, inner, kind })
            )
        )
    )
);

for (const { storage, first, inner, kind } of cases) {
    it.effect(
        `${storage}: ${first} first recovers ${kind}, inner=${inner}, across two restarts`,
        () =>
            Effect.gen(function* () {
                const retained = yield* restartStorage(storage);
                const { tool, counts } = recoveryTool(kind);

                const open = () =>
                    process("unused", [], [tool], {
                        storage: retained(),
                        policy: {
                            ...policy,
                            tools: [
                                {
                                    tool: tool.name,
                                    tier: kind === "read" ? "read" : "auto",
                                },
                            ],
                        },
                    });

                yield* Effect.scoped(
                    Effect.gen(function* () {
                        const live = yield* open();
                        yield* live.engine.receive(message);
                        yield* runExecution(live, LAUNCH, "k-m1:a0");
                        yield* seedCut(live, kind === "read", inner);
                    })
                );

                for (const generation of [1, 2]) {
                    yield* Effect.scoped(
                        Effect.gen(function* () {
                            const live = yield* open();
                            yield* live.engine.restartTickets;
                            // Another crash before launch must keep the same pending owner.
                            yield* live.engine.restartTickets;
                            const old = `k-m1:a${generation - 1}`;
                            const next = `k-m1:a${generation}`;
                            yield* runExecution(
                                live,
                                first,
                                first === HALT ? old : next
                            );

                            if (first === HALT && generation === 1) {
                                expect(
                                    yield* live.journal.outcome("k-m1", "cut")
                                ).toBeUndefined();
                                expect(
                                    (yield* live.store.ticket("k-m1"))
                                        ?.uncertain ?? []
                                ).toEqual([]);
                            }

                            yield* runExecution(
                                live,
                                first === HALT ? LAUNCH : HALT,
                                first === HALT ? next : old
                            );

                            const ticket = yield* live.store.ticket("k-m1");

                            const output = yield* live.journal.outcome(
                                "k-m1",
                                "cut"
                            );

                            const unknown =
                                kind === "write" || kind === "unknown";

                            expect(ticket?.assignments).toHaveLength(
                                generation + 1
                            );
                            expect(ticket?.uncertain ?? []).toHaveLength(
                                unknown ? 1 : 0
                            );
                            expect(output?.unknownOutcome).toBe(
                                unknown ? true : undefined
                            );
                            expect(output?.reconciled).toBe(
                                kind === "done" || kind === "not done"
                                    ? kind
                                    : undefined
                            );
                            expect(
                                yield* live.journal.unfinished("k-m1")
                            ).toEqual([]);
                            expect(
                                unansweredCalls(
                                    yield* live.journal.transcript("k-m1")
                                )
                            ).toEqual([]);
                            expect(counts().runs).toBe(kind === "read" ? 1 : 0);
                            expect(counts().lookups).toBe(
                                kind === "read" || kind === "write"
                                    ? 0
                                    : kind === "unknown"
                                      ? generation
                                      : 1
                            );
                        })
                    );
                }
            })
    );
}
