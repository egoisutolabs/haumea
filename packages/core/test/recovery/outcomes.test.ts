// Confirmed recovery repairs Ticket uncertainty even across halt order and partial commits.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { interruptCutCalls } from "../../src/executor/reconcile.ts";
import { recoveryFixture } from "./fixture.ts";

for (const answer of ["done", "not done"] as const) {
    for (const orphan of [false, true]) {
        for (const first of ["halt", "recover"] as const) {
            it.effect(
                `${answer}, orphan=${orphan}, ${first} first leaves no unchecked call`,
                () =>
                    Effect.gen(function* () {
                        const h = yield* recoveryFixture();
                        h.answer(answer);
                        yield* h.seed(orphan);

                        const halt = interruptCutCalls({
                            journal: h.journal,
                            lock: h.lock,
                            ticketId: h.ticket.id,
                            record: (cut) =>
                                h.raw.recordUncertain(h.ticket.id, cut),
                        });

                        if (first === "halt") yield* halt;
                        yield* h.recover();

                        if (first === "recover") yield* halt;
                        const ticket = yield* h.store.ticket(h.ticket.id);
                        expect(
                            ticket?.uncertain?.filter(
                                (entry) => entry.checkedAt === undefined
                            ) ?? []
                        ).toEqual([]);
                        expect(
                            (yield* h.journal.outcome(h.ticket.id, "cut"))?.text
                        ).toContain("host confirmed");
                        expect(h.counts()).toEqual({ runs: 0, lookups: 1 });
                        yield* h.recover();
                        expect(h.counts().lookups).toBe(1);
                    })
            );
        }

        it.effect(
            `${answer}, orphan=${orphan}, repairs a crash after the Journal write`,
            () =>
                Effect.gen(function* () {
                    const h = yield* recoveryFixture();
                    h.answer(answer);
                    yield* h.seed(orphan);
                    yield* h.raw.recordUncertain(h.ticket.id, [
                        { callId: "cut", tool: h.tool.name },
                    ]);

                    const crashJournal = {
                        ...h.journal,
                        finish: (
                            id: string,
                            output: Parameters<typeof h.journal.finish>[1]
                        ) =>
                            h.journal
                                .finish(id, output)
                                .pipe(
                                    Effect.andThen(Effect.die("lost process"))
                                ),
                    };

                    const exit = yield* h
                        .recover({ journal: crashJournal })
                        .pipe(Effect.exit);

                    expect(exit._tag).toBe("Failure");
                    expect(
                        (yield* h.store.ticket(h.ticket.id))?.uncertain?.[0]
                            ?.checkedAt
                    ).toBeUndefined();
                    expect(
                        (yield* h.journal.outcome(h.ticket.id, "cut"))?.text
                    ).toContain("host confirmed");
                    yield* h.recover();

                    const checked = (yield* h.store.ticket(h.ticket.id))
                        ?.uncertain?.[0]?.checkedAt;

                    expect(checked).toBeDefined();
                    yield* h.recover();
                    expect(
                        (yield* h.store.ticket(h.ticket.id))?.uncertain?.[0]
                            ?.checkedAt
                    ).toBe(checked);
                    expect(h.counts()).toEqual({ runs: 0, lookups: 1 });
                })
        );
    }
}
