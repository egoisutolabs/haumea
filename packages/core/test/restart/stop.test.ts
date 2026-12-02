// A person's stop still accounts for inherited reads before a replacement can launch.
import { expect, it } from "@effect/vitest";
import { Context, Effect } from "effect";
import { Activities } from "../../src/executor/activity.ts";
import { HALT, LAUNCH } from "../../src/executor/queued.ts";
import { INTERRUPTED } from "../../src/executor/reconcile.ts";
import { message, process } from "../support/process.ts";
import {
    restartStorage,
    runExecution,
    seedCut,
} from "../support/restart-effects.ts";

for (const storage of ["memory", "sqlite"] as const) {
    for (const first of ["k-m1:a0", "k-m1:a1"]) {
        it.effect(
            `${storage}: stop before replacement launch, ${first} halts first`,
            () =>
                Effect.gen(function* () {
                    const retained = yield* restartStorage(storage);

                    const live = yield* process("unused", [], [], {
                        storage: retained(),
                    });

                    yield* live.engine.receive(message);
                    yield* runExecution(live, LAUNCH, "k-m1:a0");
                    yield* seedCut(live, true, true);
                    yield* live.engine.restartTickets;
                    yield* live.engine.stop("k-m1", "person stopped it");
                    yield* runExecution(live, HALT, first);
                    yield* runExecution(
                        live,
                        HALT,
                        first === "k-m1:a0" ? "k-m1:a1" : "k-m1:a0"
                    );
                    yield* runExecution(live, LAUNCH, "k-m1:a1");
                    const ticket = yield* live.store.ticket("k-m1");

                    expect(ticket?.ended?.by).toBe("person");
                    expect(ticket?.uncertain).toMatchObject([
                        { callId: "cut" },
                    ]);
                    expect(ticket?.uncertain).toHaveLength(1);
                    expect(
                        (yield* live.journal.outcome("k-m1", "cut"))?.text
                    ).toBe(INTERRUPTED);
                    expect(
                        yield* Context.get(live.context, Activities).get("k-m1")
                    ).toBeUndefined();
                    yield* live.engine.restartTickets;
                    expect(
                        (yield* live.store.ticket("k-m1"))?.assignments
                    ).toHaveLength(2);
                })
        );
    }
}
