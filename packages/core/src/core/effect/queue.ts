// The effect queue port: the durable queue of effects, the rows it holds, and the queue in memory.
import { Context, Effect, Queue, Clock, Layer, Ref } from "effect";

/** One queued effect. `seq` keeps its queue position; `generation` grows when its payload is replaced. */
export interface EffectRow {
    readonly kind: string;
    readonly key: string;
    readonly payload: string;
    readonly seq: number;
    readonly generation: number;
    /** Failed attempts since the payload was last set. */
    readonly attempts: number;
    /** When it may run next, in epoch milliseconds. */
    readonly due: number;
}

/** A stored effect as the operator's dashboard shows it. `error` is empty while no attempt failed. */
export interface ListedEffect extends EffectRow {
    readonly error: string;
}

/** The `due` of a parked effect: it never comes due by time. */
export const PARKED = Number.MAX_SAFE_INTEGER;

/**
 * The durable queue of effects. Call `enqueue` inside the `Store.transact` of the decision that needs the effect, so
 * both commit together. A key is unique for its kind: enqueuing it again replaces the payload of a waiting effect.
 */
export class EffectQueue extends Context.Service<
    EffectQueue,
    {
        readonly enqueue: (
            kind: string,
            key: string,
            payload: string
        ) => Effect.Effect<void>;
        /** Remove a waiting effect. An attempt that runs already ends normally. */
        readonly cancel: (kind: string, key: string) => Effect.Effect<void>;
        /** Whether an effect of `kind` (and `key`) waits. */
        readonly pending: (
            kind: string,
            key?: string
        ) => Effect.Effect<boolean>;
        /** Run the parked effects again (all, or those of `kind`), at once. */
        readonly unpark: (kind?: string) => Effect.Effect<void>;
        /**
         * Run one effect again now: one that is parked, or that failed and waits for its next try. Its failed
         * tries stay counted, and the runner is woken. Answers whether such an effect was there; one that only
         * waits for its turn, and one that is gone, are not.
         */
        readonly retryNow: (
            kind: string,
            key: string
        ) => Effect.Effect<boolean>;
        /** The keys of the parked effects of `kind`. */
        readonly parked: (kind: string) => Effect.Effect<ReadonlyArray<string>>;
        /**
         * The effects of `kind` in queue order, at most `limit`. A parked effect is not one of them. With `dueBy`,
         * only those that may run by then, so effects that wait for a retry do not fill the page (dsh).
         */
        readonly rows: (
            kind: string,
            limit: number,
            dueBy?: number
        ) => Effect.Effect<ReadonlyArray<EffectRow>>;
        /** Every stored effect, parked ones too, in queue order, each with its last error: for a person to read. */
        readonly listed: Effect.Effect<ReadonlyArray<ListedEffect>>;
        /** Remove an effect after its attempt, only if its payload did not change since (`seq` and `generation`). */
        readonly complete: (row: EffectRow) => Effect.Effect<void>;
        /** Set when an effect runs next. `failed` counts one more failed attempt and keeps its error. */
        readonly reschedule: (
            row: EffectRow,
            due: number,
            failed: string | undefined
        ) => Effect.Effect<void>;
        /** A signal that fires when an effect is enqueued, so the dispatcher does not wait for its tick. */
        readonly wake: Queue.Queue<void>;
    }
>()("haumea/EffectQueue") {}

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
            retryNow: (kind, key) =>
                Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis;

                    const found = yield* Ref.modify(rows, (map) => {
                        const row = map.get(id(kind, key));

                        return row === undefined ||
                            (row.due !== PARKED && row.attempts === 0)
                            ? [false, map]
                            : [
                                  true,
                                  new Map(map).set(id(kind, key), {
                                      ...row,
                                      due: now,
                                  }),
                              ];
                    });

                    if (found) yield* Queue.offer(wake, undefined);

                    return found;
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
