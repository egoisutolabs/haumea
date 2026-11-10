// The effect queue in memory.
import { Clock, Effect, Layer, Queue, Ref } from "effect";
import { EffectQueue, PARKED, type EffectRow } from "./effect-queue.ts";

interface MemoryRow extends EffectRow {
    readonly error: string;
}

/** The effect queue in memory, for tests and local runs. A restart loses it. */
export const MemoryEffects = Layer.effect(
    EffectQueue,
    Effect.gen(function* () {
        const rows = yield* Ref.make<ReadonlyMap<string, MemoryRow>>(new Map());
        const seq = yield* Ref.make(0);
        const wake = yield* Queue.sliding<void>(1);
        const id = (kind: string, key: string) => `${kind}\u0000${key}`;

        const own = (stored: MemoryRow | undefined, row: EffectRow) =>
            stored !== undefined &&
            stored.seq === row.seq &&
            stored.generation === row.generation;

        return {
            enqueue: (kind, key, payload) =>
                Effect.gen(function* () {
                    const next = yield* Ref.updateAndGet(seq, (n) => n + 1);
                    const now = yield* Clock.currentTimeMillis;

                    yield* Ref.update(rows, (map) => {
                        const before = map.get(id(kind, key));

                        const row: MemoryRow =
                            before === undefined
                                ? {
                                      kind,
                                      key,
                                      payload,
                                      seq: next,
                                      generation: 0,
                                      attempts: 0,
                                      due: now,
                                      error: "",
                                  }
                                : {
                                      ...before,
                                      payload,
                                      generation: before.generation + 1,
                                      attempts: 0,
                                      due: now,
                                      error: "",
                                  };

                        return new Map(map).set(id(kind, key), row);
                    });
                    yield* Queue.offer(wake, undefined);
                }),
            cancel: (kind, key) =>
                Ref.update(rows, (map) => {
                    const next = new Map(map);

                    next.delete(id(kind, key));

                    return next;
                }),
            pending: (kind, key) =>
                Effect.map(Ref.get(rows), (map) =>
                    Array.from(map.values()).some(
                        (row) =>
                            row.kind === kind &&
                            (key === undefined || row.key === key)
                    )
                ),
            unpark: (kind) =>
                Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis;

                    yield* Ref.update(
                        rows,
                        (map) =>
                            new Map(
                                Array.from(map, ([id, row]) => [
                                    id,
                                    row.due === PARKED &&
                                    (kind === undefined || row.kind === kind)
                                        ? { ...row, due: now }
                                        : row,
                                ])
                            )
                    );
                    yield* Queue.offer(wake, undefined);
                }),
            parked: (kind) =>
                Effect.map(Ref.get(rows), (map) =>
                    Array.from(map.values()).flatMap((row) =>
                        row.kind === kind && row.due === PARKED ? [row.key] : []
                    )
                ),
            rows: (kind, limit, dueBy = PARKED - 1) =>
                Effect.map(Ref.get(rows), (map) =>
                    Array.from(map.values())
                        .filter((row) => row.kind === kind && row.due <= dueBy)
                        .sort((left, right) => left.seq - right.seq)
                        .slice(0, limit)
                ),
            listed: Effect.map(Ref.get(rows), (map) =>
                Array.from(map.values()).sort(
                    (left, right) => left.seq - right.seq
                )
            ),
            complete: (row) =>
                Ref.update(rows, (map) => {
                    if (!own(map.get(id(row.kind, row.key)), row)) return map;

                    const next = new Map(map);

                    next.delete(id(row.kind, row.key));

                    return next;
                }),
            reschedule: (row, due, failed) =>
                Ref.update(rows, (map) => {
                    const stored = map.get(id(row.kind, row.key));

                    if (stored === undefined || !own(stored, row)) return map;

                    return new Map(map).set(id(row.kind, row.key), {
                        ...stored,
                        due,
                        attempts:
                            stored.attempts + (failed === undefined ? 0 : 1),
                        error: failed ?? stored.error,
                    });
                }),
            wake,
        };
    })
);
