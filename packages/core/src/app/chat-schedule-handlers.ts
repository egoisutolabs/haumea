// The run of a chat schedule: what happens when its timer is due, and the timer of the run after it.
import { Clock, Effect, Option, Queue } from "effect";
import { Engine, type EngineForSources } from "../core/engine.ts";
import { handlers } from "../core/handlers.ts";
import * as Membership from "../core/membership.ts";
import { listedPerson } from "../core/policy/admission.ts";
import { Outbox, PolicySource, Store } from "../core/ports.ts";
import {
    chatTrigger,
    firing,
    nextFire,
    scheduleThread,
} from "../core/schedules.ts";
import { Timers } from "../core/timers.ts";
import { Admitted } from "../sources/inbox.ts";
import { arm, CHAT_SCHEDULE, decode, stored } from "./chat-schedule-timers.ts";

/**
 * The handler of `chat-schedule` timers: as for a config schedule, but the run is its owner's request, so it stops,
 * with one note in its conversation, once the owner is no longer on the allowed list.
 */
export const chatScheduleHandlers = Effect.gen(function* () {
    const engine: EngineForSources = yield* Engine;
    const store = yield* Store;
    const admitted = yield* Admitted;
    const timers = yield* Timers;
    const outbox = yield* Outbox;
    const policies = yield* PolicySource;

    // A schedule is there as long as its timer is stored. A cancel removes the timer; a run that had the timer in
    // hand before the cancel must not set it again, or the schedule would be back.
    const there = (id: string) =>
        Effect.map(stored(timers), (all) =>
            all.some((entry) => entry.schedule.id === id)
        );

    // The look and the new timer are one transaction: a cancel comes before both or after both, never between.
    const armIfThere = (
        schedule: Parameters<typeof arm>[1],
        at: number,
        checked?: number
    ) =>
        store.transact(
            Effect.gen(function* () {
                if (yield* there(schedule.id))
                    yield* arm(timers, schedule, at, checked);
            })
        );

    const fire = (payload: string) =>
        Effect.gen(function* () {
            const due = decode(payload);

            if (Option.isNone(due)) return;

            const { schedule, at } = due.value;

            if (!(yield* there(schedule.id))) return;
            const now = yield* Clock.currentTimeMillis;
            const trigger = chatTrigger(schedule, at);
            const time = new Date(at).toISOString();

            // The request holds only while its owner may still ask: else the schedule stops here.
            if (
                listedPerson(yield* policies.current, schedule.owner) ===
                undefined
            ) {
                yield* outbox.send({
                    id: `schedule-stopped:${schedule.id}`,
                    channel: schedule.post,
                    text: `The schedule "${schedule.text.slice(0, 80)}" stopped: ${schedule.owner.name ?? schedule.owner.id} is no longer on the allowed list.`,
                    purpose: "attention",
                });

                return yield* engine.skip(
                    trigger,
                    "stopped: the owner is no longer on the allowed list"
                );
            }

            const thread = yield* store.thread(scheduleThread(schedule.id));

            const open =
                thread === undefined ? [] : Membership.participants(thread);

            const what = firing(at, now, open);

            if (what.kind === "early")
                return yield* armIfThere(schedule, at, now);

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

            // Read again: a cancel may have come while this run was admitted.
            yield* armIfThere(schedule, nextFire(schedule, now));
        });

    return handlers({
        timers: { [CHAT_SCHEDULE]: (timer) => fire(timer.payload) },
    });
});
