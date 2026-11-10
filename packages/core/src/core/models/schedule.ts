// A schedule: a cron that makes a Trigger for its own Thread, as Claude Code's scheduled routines. The Policy decides
// what the Trigger may do, as for any event (design part C). The config holds the schedules; timers hold their times.
import { Schema } from "effect";
import { ActorRef, ChannelRef } from "./refs.ts";

export const Schedule = Schema.Struct({
    /** Unique, and the row of the `schedule` Source in the admission table. */
    id: Schema.String,
    /** A cron expression: minute, hour, day of month, month, day of week. */
    cron: Schema.String,
    /** An IANA time zone, such as `Europe/Berlin`. The default is UTC. */
    tz: Schema.optionalKey(Schema.String),
    /** What each run asks for. */
    text: Schema.String,
    /** Where the runs' results go: a conversation of a configured Source. */
    post: ChannelRef,
    /** The one rule a run may be accepted under. */
    rule: Schema.String,
});

export type Schedule = typeof Schedule.Type;

/**
 * A schedule a person asked for in chat (`haumea_schedule`, part C5–C7). It fires as that person's request, so it needs
 * no rule; it stops when they leave the allowed list.
 */
export const ChatSchedule = Schema.Struct({
    id: Schema.String,
    cron: Schema.String,
    tz: Schema.optionalKey(Schema.String),
    text: Schema.String,
    /** The conversation where it was asked for: the runs post there. */
    post: ChannelRef,
    /** The person who asked for it. */
    owner: ActorRef,
    /** The Ticket that created it. */
    ticketId: Schema.String,
    createdAt: Schema.String,
});

export type ChatSchedule = typeof ChatSchedule.Type;

/** When a cron fires: the part of a schedule that the timing reads. */
export type Timing = Pick<Schedule, "cron" | "tz">;
