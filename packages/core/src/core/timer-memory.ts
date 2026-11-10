// Timers in memory.
import { Effect, Layer, Ref } from "effect";
import { Timers, type Timer } from "./timer-store.ts";

/** Timers in memory, for tests and local runs. A restart loses them. */
export const MemoryTimers = Layer.effect(
    Timers,
    Effect.gen(function* () {
        const timers = yield* Ref.make<ReadonlyMap<string, Timer>>(new Map());

        return {
            schedule: (timer) =>
                Ref.update(timers, (map) => new Map(map).set(timer.id, timer)),
            cancel: (id) =>
                Ref.update(timers, (map) => {
                    const next = new Map(map);

                    next.delete(id);

                    return next;
                }),
            due: (now) =>
                Effect.map(Ref.get(timers), (map) =>
                    Array.from(map.values())
                        .filter((timer) => timer.at <= now)
                        .sort((left, right) => left.at - right.at)
                ),
            complete: (timer) =>
                Ref.update(timers, (map) => {
                    const stored = map.get(timer.id);

                    if (
                        stored === undefined ||
                        stored.at !== timer.at ||
                        stored.payload !== timer.payload
                    )
                        return map;

                    const next = new Map(map);

                    next.delete(timer.id);

                    return next;
                }),
        };
    })
);
