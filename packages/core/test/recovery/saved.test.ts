// Saved host confirmations repair uncertainty independently of transcript repair and current authority.
import { expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import { textOutput } from "../../src/agent/tool.ts";
import { recoveryFixture } from "./fixture.ts";

for (const legacy of [true, false]) {
    it.effect(
        `repairs a saved confirmation with legacy=${legacy}, even after revocation`,
        () =>
            Effect.gen(function* () {
                const h = yield* recoveryFixture();
                yield* h.seed(true);
                yield* h.raw.recordUncertain(h.ticket.id, [
                    { callId: "cut", tool: h.tool.name },
                ]);

                const output = legacy
                    ? textOutput(
                          "The host confirmed after a restart that this call took effect."
                      )
                    : {
                          ...textOutput("The host changed its wording."),
                          reconciled: "done" as const,
                      };

                yield* h.journal.finish("cut", output);
                yield* Ref.set(h.policy, {
                    ...h.firstPolicy,
                    sources: {},
                    tools: [],
                });
                yield* h.recover();
                expect(
                    (yield* h.store.ticket(h.ticket.id))?.uncertain?.[0]
                        ?.checkedAt
                ).toBeDefined();
                expect(h.counts()).toEqual({ runs: 0, lookups: 0 });
                expect(yield* h.journal.outcome(h.ticket.id, "cut")).toEqual(
                    output
                );
            })
    );
}
