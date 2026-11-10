// The schedules of the config at work: a `schedule` timer per schedule, armed at start; each firing makes a Trigger
// (`core/schedules.ts`) that goes in as any Source's does, or records why it does not run. The Policy decides the rest.
import { Clock, Context, Effect, Layer, Option, Queue, Schema } from "effect";
import { Engine, type EngineForSources } from "../core/engine.ts";
import { handlers } from "../core/handlers.ts";
import * as Membership from "../core/membership.ts";
import type { Schedule } from "../core/models/schedule.ts";
import { Store } from "../core/ports.ts";
import {
    firing,
    nextFire,
    scheduleThread,
    scheduleTrigger,
} from "../core/schedules.ts";
import { Timers } from "../core/timers.ts";
import { Admitted } from "../sources/inbox.ts";
import { HaumeaConfig } from "./config.ts";

/** The schedules of the config. */
export class Schedules extends Context.Service<
    Schedules,
    ReadonlyArray<Schedule>
>()("haumea/Schedules") {
    static readonly layerOf = (schedules: ReadonlyArray<Schedule>) =>
        Layer.succeed(Schedules, schedules);

    /** The schedules of the loaded config. */
    static readonly configured = Layer.effect(
        Schedules,
        Effect.map(HaumeaConfig, (config) => config.schedules ?? [])
    );
}

/** The timer kind of a schedule's next run. */
const SCHEDULE = "schedule";

/** The payload of a `schedule` timer: the schedule and the time of the run it fires. */
const ScheduleDue = Schema.fromJsonString(
    Schema.Struct({
        id: Schema.String,
        at: Schema.Number,
        /** Set when an early firing set the timer again, so the runner keeps it. */
        checked: Schema.optionalKey(Schema.Number),
    })
);

const timerId = (id: string): string => `schedule:${id}`;

const arm = (
    timers: Timers["Service"],
    id: string,
    at: number,
    checked?: number
) =>
    Effect.gen(function* () {
        const payload = yield* Schema.encodeEffect(ScheduleDue)(
            checked === undefined ? { id, at } : { id, at, checked }
        ).pipe(Effect.orDie);

        yield* timers.schedule({
            id: timerId(id),
            kind: SCHEDULE,
            at,
            payload,
        });
    });

/** At start: a schedule without a timer gets one for its next run. A stored timer keeps its time (pi rule). */
export const armSchedules = Effect.gen(function* () {
    const schedules = yield* Schedules;
    const timers = yield* Timers;
    const now = yield* Clock.currentTimeMillis;

    const stored = new Set(
        (yield* timers.due(Number.MAX_SAFE_INTEGER)).map((timer) => timer.id)
    );

    for (const schedule of schedules) {
        if (!stored.has(timerId(schedule.id)))
            yield* arm(timers, schedule.id, nextFire(schedule, now));
    }
});

/**
 * The handler of `schedule` timers. The run goes in first, then the next timer: a crash between them fires the
 * same run again, which the Engine takes as a duplicate (the Trigger id names the run's time).
 */
export const scheduleHandlers = Effect.gen(function* () {
    const schedules = yield* Schedules;
    const engine: EngineForSources = yield* Engine;
    const store = yield* Store;
    const admitted = yield* Admitted;
    const timers = yield* Timers;

    const fire = (payload: string) =>
        Effect.gen(function* () {
            const due = Schema.decodeUnknownOption(ScheduleDue)(payload);

            if (Option.isNone(due)) return;

            const { id, at } = due.value;
            const schedule = schedules.find((entry) => entry.id === id);

            // A schedule taken out of the config fires no more.
            if (schedule === undefined) return;

            const now = yield* Clock.currentTimeMillis;
            const thread = yield* store.thread(scheduleThread(id));

            const open =
                thread === undefined ? [] : Membership.participants(thread);

            const what = firing(at, now, open);
            const trigger = scheduleTrigger(schedule, at);
            const time = new Date(at).toISOString();

            if (what.kind === "early") return yield* arm(timers, id, at, now);

            if (what.kind === "run") {
                if ((yield* engine.admit(trigger)) === "queued")
                    yield* Queue.offer(admitted, trigger);
            } else if (what.kind === "missed") {
                yield* engine.skip(
                    trigger,
                    `missed: the run of ${time} was due while haumea was not running`
                );
            } else {
                yield* engine.skip(
                    trigger,
                    `skipped: the previous run's Ticket ${what.ticketId} is still open`
                );
            }

            // One run at most, whatever was missed: the next time is the first one after now.
            yield* arm(timers, id, nextFire(schedule, now));
        });

    return handlers({
        timers: { [SCHEDULE]: (timer) => fire(timer.payload) },
    });
});
