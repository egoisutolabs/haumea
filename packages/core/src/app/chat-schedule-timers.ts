// A chat schedule as a timer: the payload is the schedule and its next run's time, so the timers are its only store.
import { Effect, Option, Schema } from "effect";
import { ChatSchedule } from "../core/models/schedule.ts";
import type { Timers } from "../core/timers.ts";

/** The timer kind of a chat schedule's next run. */
export const CHAT_SCHEDULE = "chat-schedule";

const ChatDue = Schema.fromJsonString(
    Schema.Struct({
        schedule: ChatSchedule,
        at: Schema.Number,
        /** Set when an early firing set the timer again, so the runner keeps it. */
        checked: Schema.optionalKey(Schema.Number),
    })
);

/** The id of the timer of a chat schedule. */
export const timerId = (id: string): string => `chat-schedule:${id}`;

/** A stored chat schedule and its next run, when the payload of a timer reads as one. */
export const decode = Schema.decodeUnknownOption(ChatDue);

/** Set the timer of a chat schedule's next run. */
export const arm = (
    timers: Timers["Service"],
    schedule: ChatSchedule,
    at: number,
    checked?: number
) =>
    Effect.gen(function* () {
        const payload = yield* Schema.encodeEffect(ChatDue)(
            checked === undefined ? { schedule, at } : { schedule, at, checked }
        ).pipe(Effect.orDie);

        yield* timers.schedule({
            id: timerId(schedule.id),
            kind: CHAT_SCHEDULE,
            at,
            payload,
        });
    });

/** Every stored chat schedule, with its next run. */
export const stored = (timers: Timers["Service"]) =>
    Effect.map(timers.due(Number.MAX_SAFE_INTEGER), (all) =>
        all.flatMap((timer) => {
            if (timer.kind !== CHAT_SCHEDULE) return [];

            const due = decode(timer.payload);

            return Option.isSome(due)
                ? [{ schedule: due.value.schedule, next: due.value.at }]
                : [];
        })
    );
