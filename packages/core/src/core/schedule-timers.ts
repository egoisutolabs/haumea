// The chat schedules as timers (part C5–C7). Each one is stored as its own timer: the payload is the schedule and
// its next run's time, so it survives a restart with no table of its own, and cancelling it removes the timer. The
// service (`app/chat-schedules.ts`) and the Engine's stop (`engine/ticket/work.ts`) both read them here.
import { Effect, Option, Schema } from "effect";
import { ChatSchedule } from "./models/schedule.ts";
import type { Timers } from "./timers.ts";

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

/**
 * Cancel the chat schedules that a Ticket made, as a person's stop of the Ticket does: what the stopped work
 * scheduled makes no more requests in a person's name (invariant 7). Answers the ids it cancelled.
 */
export const cancelOfTicket = (timers: Timers["Service"], ticketId: string) =>
    Effect.gen(function* () {
        const made = (yield* stored(timers)).filter(
            ({ schedule }) => schedule.ticketId === ticketId
        );

        yield* Effect.forEach(
            made,
            ({ schedule }) => timers.cancel(timerId(schedule.id)),
            { discard: true }
        );

        return made.map(({ schedule }) => schedule.id);
    });
