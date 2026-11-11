// The chat schedules at work (part C5–C7). Each one is stored as its own timer: the payload is the schedule and its
// next run's time, so it survives a restart with no table of its own, and cancelling it removes the timer.
import { Clock, Effect, Layer } from "effect";
import type { ChatSchedule } from "../core/models/schedule.ts";
import { isOpen, type Ticket } from "../core/models/ticket.ts";
import { Store } from "../core/ports.ts";
import { ScheduleBook } from "../core/schedule-book.ts";
import { MAX_PER_PERSON, nextFire, timingProblem } from "../core/schedules.ts";
import { Timers } from "../core/timers.ts";
import { arm, stored, timerId } from "./chat-schedule-timers.ts";

export { chatScheduleHandlers } from "./chat-schedule-handlers.ts";

/** The schedule book on the timers. */
export const ChatSchedules = Layer.effect(
    ScheduleBook,
    Effect.gen(function* () {
        const timers = yield* Timers;
        const store = yield* Store;

        /**
         * Who asks for a schedule now: the person of the newest request the Ticket got, not always the person who
         * opened it. Each run is that person's request, counts against their limit, and stops when they leave the
         * allowed list. A context message asks for nothing.
         */
        const asker = (ticket: Ticket) =>
            Effect.gen(function* () {
                const requests = (ticket.inputs ?? []).filter(
                    (input) =>
                        input.kind === "trigger" && input.context !== true
                );

                for (const input of requests.toReversed()) {
                    const trigger = yield* store.trigger(input.id);

                    if (trigger?.actor.human === true) return trigger.actor;
                }

                return ticket.mandate.actor;
            });

        return {
            create: (given, spec) =>
                Effect.gen(function* () {
                    // The stored Ticket decides, not the one a run holds: a stopped Ticket makes no schedule.
                    const ticket = yield* store.ticket(given.id);

                    if (ticket === undefined || !isOpen(ticket))
                        return { refused: "this Ticket is not open any more" };

                    const owner = yield* asker(ticket);
                    const post = ticket.channels[0];
                    const now = yield* Clock.currentTimeMillis;

                    if (ticket.mandate.strength !== "explicit" || !owner.human)
                        return {
                            refused:
                                "only a person's request can create a schedule",
                        };

                    if (post === undefined)
                        return { refused: "this Ticket has no conversation" };

                    const timing = timingProblem(spec, now);

                    if (timing !== undefined) return { refused: timing };

                    const all = yield* stored(timers);

                    const mine = all.filter(
                        ({ schedule }) =>
                            schedule.owner.source === owner.source &&
                            schedule.owner.id === owner.id
                    );

                    if (mine.length >= MAX_PER_PERSON)
                        return {
                            refused: `a person has at most ${MAX_PER_PERSON} schedules; cancel one first`,
                        };

                    const base = {
                        // The time and the count, so two made at once differ.
                        id: `s${now.toString(36)}${all.length.toString(36)}`,
                        cron: spec.cron,
                        text: spec.text,
                        post,
                        owner,
                        ticketId: ticket.id,
                        createdAt: new Date(now).toISOString(),
                    };

                    const schedule: ChatSchedule =
                        spec.tz === undefined ? base : { ...base, tz: spec.tz };

                    yield* arm(timers, schedule, nextFire(schedule, now));

                    return { id: schedule.id };
                }),
            list: (post) =>
                Effect.map(stored(timers), (all) =>
                    all.filter(
                        ({ schedule }) =>
                            schedule.post.source === post.source &&
                            schedule.post.address === post.address
                    )
                ),
            cancel: (ticket, id) =>
                Effect.gen(function* () {
                    const found = (yield* stored(timers)).find(
                        ({ schedule }) => schedule.id === id
                    );

                    if (found === undefined)
                        return { refused: "there is no such schedule" };

                    const asker = ticket.mandate.actor;
                    const owner = found.schedule.owner;

                    // The owner, or a person allowed on the owner's Source (an explicit Mandate is a listed person's).
                    if (
                        ticket.mandate.strength !== "explicit" ||
                        asker.source !== owner.source
                    )
                        return {
                            refused:
                                "only its owner or a person allowed on its Source can cancel it",
                        };

                    yield* timers.cancel(timerId(id));

                    return { done: true };
                }),
        };
    })
);
