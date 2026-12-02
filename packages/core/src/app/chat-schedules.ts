// The chat schedules at work (part C5–C7). Each one is stored as its own timer: the payload is the schedule and its
// next run's time, so it survives a restart with no table of its own, and cancelling it removes the timer. This file
// holds the timer of a schedule, the run when its timer is due with the timer of the run after it, and the service.
import { Effect, Option, Schema, Clock, Queue, Layer } from "effect";
import { ChatSchedule } from "../core/models/schedule.ts";
import { Timers } from "../core/timers.ts";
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
    MAX_PER_PERSON,
    timingProblem,
} from "../core/schedules.ts";
import { Admitted } from "../sources/inbox.ts";
import { isOpen, type Ticket } from "../core/models/ticket.ts";
import { ScheduleBook } from "../core/schedule-book.ts";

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
