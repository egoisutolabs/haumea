// Both Approval records keep the times of an Approval and read them in pages, in the same order.
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalLog, MemoryApprovalLog } from "../../src/core/approvals.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";

afterEach(() => vi.restoreAllMocks());

const request = (id: string) => ({
    id,
    ticketId: "t",
    tool: "deploy",
    summary: "s",
    channels: [],
});

describe("approval activity", () => {
    it.each([
        ["memory", MemoryApprovalLog],
        ["sqlite", sqliteAt(":memory:")],
    ] as const)(
        "orders Approvals on %s by newest time then id, and moves one when it ends",
        async (_name, layer) => {
            const clock = vi.spyOn(Date, "now").mockReturnValue(1000);

            await Effect.runPromise(
                Effect.gen(function* () {
                    const log = yield* ApprovalLog;

                    const ids = (
                        rows: ReadonlyArray<{ request: { id: string } }>
                    ) => rows.map((row) => row.request.id);

                    for (const id of ["b", "a", "é", "z"])
                        yield* log.put(request(id));
                    // A second put of one id keeps the first record and its time.
                    clock.mockReturnValue(1001);
                    yield* log.put(request("a"));
                    yield* log.put(request("late"));
                    expect(ids(yield* log.since({ at: 1000 }, 200))).toEqual([
                        "a",
                        "b",
                        "z",
                        "é",
                        "late",
                    ]);
                    expect(
                        ids(yield* log.since({ at: 1000, id: "b" }, 2))
                    ).toEqual(["z", "é"]);
                    expect(
                        ids(yield* log.since({ at: 1000, id: "é" }, 200))
                    ).toEqual(["late"]);
                    expect(
                        ids(yield* log.since({ at: 1000 }, 200, 1000))
                    ).toEqual(["a", "b", "z", "é"]);
                    expect(yield* log.since({ at: 1002 }, 200)).toEqual([]);
                    expect(yield* log.since({ at: 1000 }, 0)).toEqual([]);

                    clock.mockReturnValue(1005);
                    yield* log.settle("a", "approve");
                    clock.mockReturnValue(1006);
                    // An Approval that ended keeps its first end and its time.
                    yield* log.settle("a", "deny");
                    expect(yield* log.get("a")).toEqual({
                        request: request("a"),
                        state: "approve",
                        askedAt: 1000,
                        settledAt: 1005,
                    });
                    expect(ids(yield* log.since({ at: 1002 }, 200))).toEqual([
                        "a",
                    ]);

                    clock.mockReturnValue(1007);
                    yield* log.supersedePending;
                    expect(
                        (yield* log.since({ at: 1002 }, 200)).map((row) => [
                            row.request.id,
                            row.state,
                            row.settledAt,
                        ])
                    ).toEqual([
                        ["a", "approve", 1005],
                        ["b", "superseded", 1007],
                        ["late", "superseded", 1007],
                        ["z", "superseded", 1007],
                        ["é", "superseded", 1007],
                    ]);
                }).pipe(Effect.provide(layer))
            );
        }
    );
});
