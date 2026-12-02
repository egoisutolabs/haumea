// Authority changes during awaited hooks must block recovery and watch calls.
import { expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import type { CallGates } from "../../src/executor/tool/gates.ts";
import { recoveryFixture } from "./fixture.ts";

for (const path of ["replay", "reconcile", "poll"] as const) {
    const changes =
        path === "reconcile"
            ? (["deny", "mandate"] as const)
            : path === "poll"
              ? ([
                    "deny",
                    "auto",
                    "confirm",
                    "mandate",
                    "stop",
                    "cancel",
                ] as const)
              : (["deny", "auto", "confirm", "mandate"] as const);

    for (const change of changes) {
        it.effect(`${path} refuses after ${change} during a hook`, () =>
            Effect.gen(function* () {
                let notices = 0;
                let revoke: Effect.Effect<void> = Effect.void;

                const gates: CallGates = {
                    before: () =>
                        Effect.yieldNow.pipe(
                            Effect.andThen(Effect.suspend(() => revoke)),
                            Effect.as(undefined)
                        ),
                    after: () =>
                        Effect.sync(() => {
                            notices++;
                        }),
                };

                const h = yield* recoveryFixture(
                    path === "reconcile" ? "auto" : "read",
                    gates
                );

                revoke =
                    change === "stop"
                        ? h.raw
                              .stop(h.ticket.id, "stopped during hook")
                              .pipe(Effect.asVoid)
                        : change === "cancel"
                          ? h.raw
                                .cancelWatch(h.ticket.id, "w1")
                                .pipe(Effect.asVoid)
                          : Ref.set(
                                h.policy,
                                change === "mandate"
                                    ? { ...h.firstPolicy, sources: {} }
                                    : {
                                          ...h.firstPolicy,
                                          tools: [
                                              {
                                                  tool: h.tool.name,
                                                  tier: change,
                                              },
                                          ],
                                      }
                            );

                if (path === "poll") {
                    yield* h.raw.watch(h.ticket.id, {
                        tool: h.tool.name,
                        args: {},
                        every: 60,
                        until: { contains: "done" },
                        minutes: 5,
                        note: "receipt",
                    });
                    yield* h.fire();
                    yield* h.poll;
                } else {
                    yield* h.seed();
                    yield* h.recover();
                }

                expect(h.counts()).toEqual({ runs: 0, lookups: 0 });
                expect(notices).toBe(0);
            })
        );
    }
}
