// The chat schedules, as a Ticket's agent sees them (`haumea_schedule`, part C5–C7). The host checks every rule here,
// not the agent: only a person's request creates one, at most 5 per person, at most once an hour.
import { Context, type Effect } from "effect";
import type { ChannelRef } from "./models/refs.ts";
import type { ChatSchedule } from "./models/schedule.ts";
import type { Ticket } from "./models/ticket.ts";

/** What a person asks for: when, and what each run does. */
export interface ScheduleSpec {
    readonly cron: string;
    readonly tz?: string;
    readonly text: string;
}

export class ScheduleBook extends Context.Service<
    ScheduleBook,
    {
        /**
         * Create a schedule for the Ticket's person, posting to its conversation. Refused unless the Ticket's Mandate
         * is explicit (a person asked), the cron parses and fires at most once an hour, and the person has fewer
         * than 5.
         */
        readonly create: (
            ticket: Ticket,
            spec: ScheduleSpec
        ) => Effect.Effect<
            { readonly id: string } | { readonly refused: string }
        >;
        /** The chat schedules that post to a conversation, with their next run (epoch ms). */
        readonly list: (post: ChannelRef) => Effect.Effect<
            ReadonlyArray<{
                readonly schedule: ChatSchedule;
                readonly next: number;
            }>
        >;
        /** Cancel one, for its owner or a person allowed on the owner's Source. */
        readonly cancel: (
            ticket: Ticket,
            id: string
        ) => Effect.Effect<
            { readonly done: true } | { readonly refused: string }
        >;
    }
>()("haumea/ScheduleBook") {}
