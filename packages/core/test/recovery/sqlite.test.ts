// Reopening SQLite repairs the Ticket half of a confirmed Journal outcome without another lookup.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import { Journal } from "../../src/agent/journal.ts";
import { Store } from "../../src/core/ports.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import { recoveryFixture } from "./fixture.ts";

const open = (file: string) =>
    Effect.gen(function* () {
        const context = yield* Layer.build(sqliteAt(file));

        return yield* recoveryFixture("auto", undefined, {
            journal: Context.get(context, Journal),
            store: Context.get(context, Store),
        });
    });

for (const answer of ["done", "not done"] as const) {
    for (const orphan of [false, true]) {
        it.effect(
            `reopens ${answer}, orphan=${orphan}, after a lost Ticket write`,
            () =>
                Effect.gen(function* () {
                    const directory = yield* Effect.acquireRelease(
                        Effect.sync(() =>
                            mkdtempSync(join(tmpdir(), "haumea-reconcile-"))
                        ),
                        (path) =>
                            Effect.sync(() =>
                                rmSync(path, { recursive: true, force: true })
                            )
                    );

                    const file = join(directory, "state.db");
                    yield* Effect.scoped(
                        Effect.gen(function* () {
                            const h = yield* open(file);
                            h.answer(answer);
                            yield* h.seed(orphan);
                            yield* h.raw.recordUncertain(h.ticket.id, [
                                { callId: "cut", tool: h.tool.name },
                            ]);

                            const journal = {
                                ...h.journal,
                                finish: (
                                    id: string,
                                    output: Parameters<
                                        typeof h.journal.finish
                                    >[1]
                                ) =>
                                    h.journal
                                        .finish(id, output)
                                        .pipe(
                                            Effect.andThen(
                                                Effect.die(
                                                    "lost process after Journal commit"
                                                )
                                            )
                                        ),
                            };

                            expect(
                                (yield* h
                                    .recover({ journal })
                                    .pipe(Effect.exit))._tag
                            ).toBe("Failure");
                            expect(
                                (yield* h.store.ticket(h.ticket.id))
                                    ?.uncertain?.[0]?.checkedAt
                            ).toBeUndefined();
                            expect(h.counts()).toEqual({ runs: 0, lookups: 1 });
                        })
                    );

                    const checked = yield* Effect.scoped(
                        Effect.gen(function* () {
                            const h = yield* open(file);
                            yield* h.recover();
                            expect(
                                (yield* h.journal.outcome(h.ticket.id, "cut"))
                                    ?.isError
                            ).toBe(answer === "not done");
                            expect(
                                (yield* h.journal.outcome(h.ticket.id, "cut"))
                                    ?.reconciled
                            ).toBe(answer);
                            expect(h.counts()).toEqual({ runs: 0, lookups: 0 });

                            const at = (yield* h.store.ticket(h.ticket.id))
                                ?.uncertain?.[0]?.checkedAt;

                            expect(at).toBeDefined();

                            return at;
                        })
                    );

                    yield* Effect.scoped(
                        Effect.gen(function* () {
                            const h = yield* open(file);
                            yield* h.recover();
                            expect(
                                (yield* h.store.ticket(h.ticket.id))
                                    ?.uncertain?.[0]?.checkedAt
                            ).toBe(checked);
                            expect(
                                (yield* h.journal.outcome(h.ticket.id, "cut"))
                                    ?.reconciled
                            ).toBe(answer);
                            expect(h.counts()).toEqual({ runs: 0, lookups: 0 });
                        })
                    );
                })
        );
    }
}
