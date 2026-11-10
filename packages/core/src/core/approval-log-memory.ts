// The Approval record in memory.
import { Effect, Layer, Ref } from "effect";
import { ApprovalLog, type ApprovalRecord } from "./approval-log.ts";

/** The Approval record in memory, for tests and local runs. */
export const MemoryApprovalLog = Layer.effect(
    ApprovalLog,
    Effect.gen(function* () {
        const records = yield* Ref.make<ReadonlyMap<string, ApprovalRecord>>(
            new Map()
        );

        return {
            put: (request) =>
                Ref.update(records, (map) =>
                    map.has(request.id)
                        ? map
                        : new Map(map).set(request.id, {
                              request,
                              state: "pending",
                          })
                ),
            get: (id) => Effect.map(Ref.get(records), (map) => map.get(id)),
            settle: (id, state) =>
                Ref.update(records, (map) => {
                    const record = map.get(id);

                    return record === undefined || record.state !== "pending"
                        ? map
                        : new Map(map).set(id, { ...record, state });
                }),
            supersedePending: Ref.update(
                records,
                (map) =>
                    new Map(
                        Array.from(map, ([id, record]) => [
                            id,
                            record.state === "pending"
                                ? { ...record, state: "superseded" as const }
                                : record,
                        ])
                    )
            ),
        };
    })
);
