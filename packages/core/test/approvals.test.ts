// Tests of durable Approvals: the record outlives its wait, so a late answer is recognized and answered.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { Approvals, type ApprovalRequest } from "../src/core/approvals.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";

const request: ApprovalRequest = {
    id: "k-1:c1",
    ticketId: "k-1",
    tool: "jenkins_build_job",
    summary: "job=deploy",
    channels: [{ source: "ops", address: "c1" }],
};

const answer = { approvalId: "k-1:c1", verdict: "approve" as const };

const approvalsOn = (file: string) =>
    Layer.build(Approvals.layer.pipe(Layer.provide(sqliteAt(file)))).pipe(
        Effect.flatMap((context) =>
            Approvals.pipe(Effect.provideContext(context))
        )
    );

describe("durable Approvals", () => {
    it.effect("records the outcome of an answered Approval", () =>
        Effect.gen(function* () {
            const file = join(
                mkdtempSync(join(tmpdir(), "haumea-approvals-")),
                "db"
            );

            const approvals = yield* approvalsOn(file);

            const waiting = yield* approvals
                .request(request, "30 minutes", Effect.void)
                .pipe(Effect.forkScoped);

            yield* approvals.pending.pipe(
                Effect.repeat({ until: (list) => list.length > 0 })
            );
            expect(yield* approvals.answer(answer, request.channels)).toBe(
                true
            );
            expect(yield* Fiber.join(waiting)).toBe("approve");

            // A second answer finds the closed record, from its conversation only.
            expect(yield* approvals.answer(answer, request.channels)).toBe(
                false
            );
            expect(
                (yield* approvals.closed(answer, request.channels))?.state
            ).toBe("approve");
            expect(
                yield* approvals.closed(answer, [
                    { source: "ops", address: "other" },
                ])
            ).toBeUndefined();
        })
    );

    it.effect("supersedes an Approval whose wait a restart cut", () =>
        Effect.gen(function* () {
            const file = join(
                mkdtempSync(join(tmpdir(), "haumea-approvals-")),
                "db"
            );

            // The first process asks, and stops while the Approval waits.
            yield* Effect.scoped(
                Effect.gen(function* () {
                    const first = yield* approvalsOn(file);

                    yield* first
                        .request(request, "30 minutes", Effect.void)
                        .pipe(Effect.forkScoped);
                    yield* first.pending.pipe(
                        Effect.repeat({ until: (list) => list.length > 0 })
                    );
                })
            );

            const second = yield* approvalsOn(file);

            expect(yield* second.answer(answer, request.channels)).toBe(false);
            expect(
                (yield* second.closed(answer, request.channels))?.state
            ).toBe("superseded");
        })
    );
});
